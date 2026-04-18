#!/bin/bash
# ============================================================
# SECCOM 2025 Treasure Hunt — EC2 Setup Script
# Run as: sudo bash setup-ec2.sh
# Tested on: Ubuntu 22.04 LTS
# ============================================================

set -e
echo "🚀 Starting SECCOM 2025 Treasure Hunt setup..."

# ── 1. System update ─────────────────────────────────────────
apt-get update -y && apt-get upgrade -y
apt-get install -y curl git unzip htop nginx certbot python3-certbot-nginx

# ── 2. Node.js 20 LTS ────────────────────────────────────────
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs
echo "Node: $(node -v), npm: $(npm -v)"

# ── 3. PM2 process manager ───────────────────────────────────
npm install -g pm2

# ── 4. App directory ─────────────────────────────────────────
mkdir -p /opt/treasure-hunt
useradd -r -s /bin/false appuser 2>/dev/null || true

# ── 5. Nginx static dirs ─────────────────────────────────────
mkdir -p /var/www/html/player
mkdir -p /var/www/html/admin

# Copy frontend files (adjust path if using git clone)
# cp /opt/treasure-hunt/frontend/player/index.html /var/www/html/player/
# cp /opt/treasure-hunt/frontend/admin/*.html /var/www/html/admin/

# ── 6. Nginx config ──────────────────────────────────────────
cp /opt/treasure-hunt/infrastructure/nginx.conf /etc/nginx/sites-available/treasure-hunt
ln -sf /etc/nginx/sites-available/treasure-hunt /etc/nginx/sites-enabled/treasure-hunt
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl restart nginx
echo "✅ Nginx configured"

# ── 7. Backend setup ─────────────────────────────────────────
cd /opt/treasure-hunt/backend
npm install --production

# Create .env from example (edit manually after)
if [ ! -f .env ]; then
  cp .env.example .env
  echo "⚠️  Edit /opt/treasure-hunt/backend/.env before starting!"
fi

# ── 8. DynamoDB tables ───────────────────────────────────────
# Make sure AWS IAM role is attached to EC2 first!
node scripts/setup-dynamodb.js
echo "✅ DynamoDB tables created"

# ── 9. PM2 start ─────────────────────────────────────────────
pm2 start server.js --name treasure-hunt --max-memory-restart 1G \
  --env production \
  -i 2                     # 2 instances for 8GB RAM EC2
pm2 save
pm2 startup systemd -u ubuntu --hp /home/ubuntu
echo "✅ PM2 started with 2 instances"

# ── 10. Firewall ─────────────────────────────────────────────
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
echo "✅ UFW firewall configured"

# ── 11. Kernel tuning for 1000 concurrent connections ────────
cat >> /etc/sysctl.conf << 'EOF'
# Increase connection queue
net.core.somaxconn = 65535
net.ipv4.tcp_max_syn_backlog = 65535
# Reuse TIME_WAIT sockets
net.ipv4.tcp_tw_reuse = 1
# More ephemeral ports
net.ipv4.ip_local_port_range = 1024 65535
# Increase file descriptors
fs.file-max = 200000
EOF
sysctl -p

# Increase nginx worker file limits
cat > /etc/security/limits.d/nginx.conf << 'EOF'
www-data soft nofile 65535
www-data hard nofile 65535
EOF

echo ""
echo "═══════════════════════════════════════════════════"
echo "✅ Setup complete!"
echo ""
echo "Next steps:"
echo "  1. Edit /opt/treasure-hunt/backend/.env"
echo "  2. Run: node scripts/create-admin.js"
echo "  3. Copy frontend files to /var/www/html/"
echo "  4. (Optional) Run certbot for HTTPS"
echo "  5. pm2 restart treasure-hunt"
echo ""
echo "URLs:"
echo "  Player portal: http://YOUR_EC2_IP/"
echo "  Admin portal:  http://YOUR_EC2_IP/c3kr9xp2admin"
echo "═══════════════════════════════════════════════════"
