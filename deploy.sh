#!/bin/bash
# ============================================================
# deploy.sh — Push updates to the EC2 server
# Usage: ./scripts/deploy.sh [EC2_IP] [KEY_FILE]
# Example: ./scripts/deploy.sh 13.234.56.78 ~/keys/seccom.pem
# ============================================================

EC2_IP=${1:-"YOUR_EC2_IP"}
KEY=${2:-"~/.ssh/seccom-key.pem"}
REMOTE_USER="ubuntu"
APP_DIR="/opt/treasure-hunt"

echo "📦 Deploying to $EC2_IP..."

# Sync backend
rsync -avz --exclude 'node_modules' --exclude '.env' \
  ./backend/ \
  -e "ssh -i $KEY -o StrictHostKeyChecking=no" \
  $REMOTE_USER@$EC2_IP:$APP_DIR/backend/

# Sync frontend
rsync -avz ./frontend/player/index.html \
  -e "ssh -i $KEY -o StrictHostKeyChecking=no" \
  $REMOTE_USER@$EC2_IP:/var/www/html/player/

rsync -avz ./frontend/admin/c3kr9xp2admin.html \
  -e "ssh -i $KEY -o StrictHostKeyChecking=no" \
  $REMOTE_USER@$EC2_IP:/var/www/html/admin/

# Install deps and restart
ssh -i $KEY $REMOTE_USER@$EC2_IP "
  cd $APP_DIR/backend && npm install --production
  pm2 restart treasure-hunt
  echo '✅ Restarted'
"

echo "🎉 Deploy complete!"
echo "   Player: http://$EC2_IP/"
echo "   Admin:  http://$EC2_IP/c3kr9xp2admin"
