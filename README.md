# SECCOM 2025 Treasure Hunt — Complete AWS Migration Guide
## EC2 + DynamoDB + 1000 Players | Full Step-by-Step

---

## 💰 COST ESTIMATE (5-Hour Event, 1000 Simultaneous Players)

| Service          | Config                          | Est. Cost (5hr event)  |
|------------------|---------------------------------|------------------------|
| EC2 t3.large     | 8GB RAM, 2 vCPU, On-Demand      | ~$0.42 (5hrs)          |
| EC2 t3.xlarge    | 16GB RAM, 4 vCPU (safer option) | ~$0.83 (5hrs)          |
| DynamoDB         | PAY_PER_REQUEST, ~50K ops       | ~$0.30–$1.00           |
| Data Transfer    | ~5GB out (1000 players, 5hr)    | ~$0.45                 |
| Elastic IP       | 1 static IP                     | ~$0.00 (free if used)  |
| **TOTAL**        | t3.large option                 | **~$1.50–$3.00**       |
| **TOTAL**        | t3.xlarge option (recommended)  | **~$2.50–$5.00**       |

> ✅ **Recommendation: Use t3.xlarge (16GB RAM, 4 vCPU)** for safe headroom.
> With 8GB (t3.large) the OS takes ~1GB, Node.js ~2-3GB under load — you'd be tight.
> The extra $1–2 is well worth the peace of mind for 1000 concurrent players.

### DynamoDB Details
- **Mode**: PAY_PER_REQUEST (no capacity planning needed)
- **Estimated reads**: ~200K (1000 players × avg 200 reads over 5hr)
- **Estimated writes**: ~50K (submissions + location updates)
- **Cost**: ~$0.25 per million reads, $1.25 per million writes → **< $1.00 total**

---

## 🗂️ PROJECT STRUCTURE

```
aws-treasure-hunt/
├── backend/
│   ├── server.js              # Express + WebSocket API
│   ├── package.json
│   ├── .env.example
│   └── scripts/
│       ├── setup-dynamodb.js  # Create all DynamoDB tables
│       └── create-admin.js    # Create admin account
├── frontend/
│   ├── player/
│   │   └── index.html         # Player portal (served at /)
│   └── admin/
│       └── c3kr9xp2admin.html # Admin portal (obscured URL)
├── infrastructure/
│   └── nginx.conf             # Nginx reverse proxy config
└── scripts/
    ├── setup-ec2.sh           # Full server setup script
    └── deploy.sh              # Update/redeploy script
```

---

## 📋 STEP 1: AWS ACCOUNT SETUP

### 1.1 Create AWS Account
1. Go to https://aws.amazon.com and sign up
2. Add billing alarm: CloudWatch → Alarms → Create alarm → Billing → $10 threshold

### 1.2 Create IAM Role for EC2 (CRITICAL — allows EC2 to use DynamoDB without keys in code)
1. Go to **IAM → Roles → Create Role**
2. Choose: **AWS Service → EC2**
3. Attach policy: **AmazonDynamoDBFullAccess**
4. Name it: `TreasureHuntEC2Role`
5. Click Create

---

## 📋 STEP 2: LAUNCH EC2 INSTANCE

### 2.1 Launch Instance
1. Go to **EC2 → Instances → Launch Instance**
2. Settings:
   - **Name**: `seccom-treasure-hunt`
   - **AMI**: Ubuntu Server 22.04 LTS (64-bit x86)
   - **Instance type**: `t3.xlarge` (16GB RAM, 4 vCPU) ← recommended
     - Or `t3.large` (8GB RAM) if budget is tight
   - **Key pair**: Create new → name `seccom-key` → download .pem file
   - **Network settings**: Allow SSH (port 22), HTTP (80), HTTPS (443)
   - **Storage**: 20 GB gp3 SSD
   - **IAM instance profile**: Select `TreasureHuntEC2Role`

3. Click **Launch Instance**

### 2.2 Allocate Elastic IP (so IP doesn't change on reboot)
1. Go to **EC2 → Elastic IPs → Allocate Elastic IP**
2. Click **Associate** → Select your instance
3. Note your static IP address

### 2.3 Security Group Rules
Ensure these inbound rules exist:
| Port | Protocol | Source    | Purpose        |
|------|----------|-----------|----------------|
| 22   | TCP      | Your IP   | SSH access     |
| 80   | TCP      | 0.0.0.0/0 | HTTP (players) |
| 443  | TCP      | 0.0.0.0/0 | HTTPS          |

---

## 📋 STEP 3: CONNECT AND SETUP SERVER

### 3.1 SSH into your server
```bash
chmod 400 ~/Downloads/seccom-key.pem
ssh -i ~/Downloads/seccom-key.pem ubuntu@YOUR_EC2_IP
```

### 3.2 Upload project files
On your LOCAL machine:
```bash
# Copy the entire project to EC2
scp -i ~/Downloads/seccom-key.pem -r ./aws-treasure-hunt ubuntu@YOUR_EC2_IP:/opt/treasure-hunt
```

### 3.3 Run setup script
On the EC2 server:
```bash
sudo bash /opt/treasure-hunt/scripts/setup-ec2.sh
```

This installs: Node.js 20, PM2, Nginx, and configures everything.

---

## 📋 STEP 4: CONFIGURE ENVIRONMENT

### 4.1 Edit .env file
```bash
sudo nano /opt/treasure-hunt/backend/.env
```

Fill in these values:
```env
AWS_REGION=ap-south-1
PORT=3000
JWT_SECRET=<run: openssl rand -base64 64>
ADMIN_JWT_SECRET=<run: openssl rand -base64 64>
NODE_ENV=production
```

Generate secrets:
```bash
openssl rand -base64 64  # Run twice, use for JWT_SECRET and ADMIN_JWT_SECRET
```

### 4.2 Create admin account
```bash
cd /opt/treasure-hunt/backend
ADMIN_EMAIL=your@email.com ADMIN_PASSWORD='YourSecurePassword!' node scripts/create-admin.js
```

**Save these credentials! This is your admin login.**

---

## 📋 STEP 5: DEPLOY FRONTEND

### 5.1 Copy frontend files to nginx directories
```bash
sudo cp /opt/treasure-hunt/frontend/player/index.html /var/www/html/player/
sudo cp /opt/treasure-hunt/frontend/admin/c3kr9xp2admin.html /var/www/html/admin/
sudo chown -R www-data:www-data /var/www/html/
```

### 5.2 Start the backend
```bash
cd /opt/treasure-hunt/backend
pm2 start server.js --name treasure-hunt -i 2 --max-memory-restart 2G
pm2 save
```

### 5.3 Verify everything works
```bash
# Check server is running
pm2 status

# Test API
curl http://localhost:3000/health

# Check nginx
sudo nginx -t
sudo systemctl status nginx
```

---

## 📋 STEP 6: DYNAMODB VERIFICATION

In AWS Console → DynamoDB → Tables, you should see:
- `th_teams`
- `th_clues`
- `th_submissions`
- `th_game_state`
- `th_broadcasts`
- `th_admins`
- `th_locations`

All set to **PAY_PER_REQUEST** billing mode.

---

## 📋 STEP 7: (OPTIONAL) SSL/HTTPS WITH LET'S ENCRYPT

If you have a domain name pointed to your EC2 IP:
```bash
sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com
```

Then uncomment the HTTPS block in `/etc/nginx/sites-available/treasure-hunt`.

---

## 🌐 YOUR URLS

| Portal       | URL                                      |
|--------------|------------------------------------------|
| Player Portal| `http://YOUR_EC2_IP/`                    |
| Admin Portal | `http://YOUR_EC2_IP/c3kr9xp2admin`       |

**Share only the player URL with players. Keep admin URL secret.**

---

## 🎮 RUNNING THE EVENT

### Before the event:
1. Login to admin portal at `/c3kr9xp2admin`
2. Go to **Clues** → Add all your clues (set appropriate tiers and points)
3. Go to **Game Control** → Keep game PAUSED
4. Set Tier to 1

### At event start:
1. Admin → Game Control → Click **Start** (green button)
2. Players open player portal, register teams, start playing

### During the event:
1. Monitor **Overview** tab for live leaderboard and online count
2. When ready to unlock next tier → Game Control → increment Tier
3. Use **Broadcast** to send announcements to all players
4. Watch **Submissions** tab for real-time flag submissions

### After the event:
1. Admin → Game Control → Click **Pause**
2. Take screenshot of final leaderboard

---

## 🔧 USEFUL PM2 COMMANDS

```bash
pm2 status              # Check if app is running
pm2 logs treasure-hunt  # View live logs
pm2 restart treasure-hunt
pm2 stop treasure-hunt
pm2 monit               # Live CPU/RAM dashboard (beautiful!)
```

## 🔧 USEFUL DYNAMODB COMMANDS (AWS CLI)

```bash
# Install AWS CLI on your local machine
# Then:

# See all teams
aws dynamodb scan --table-name th_teams --region ap-south-1

# See game state
aws dynamodb get-item --table-name th_game_state \
  --key '{"stateId":{"S":"global"}}' --region ap-south-1
```

---

## ⚡ PERFORMANCE NOTES (1000 PLAYERS)

The app is designed to handle 1000 concurrent players:

- **WebSocket connections**: Each player holds 1 persistent WS connection
- **t3.xlarge with 4 vCPUs and PM2 2 instances**: Can handle ~2000+ concurrent connections comfortably
- **DynamoDB PAY_PER_REQUEST**: Auto-scales, no throttling
- **Nginx**: Configured to proxy WS connections with 1hr timeout
- **Rate limiting**: 120 API requests/minute per IP, 20 flag submissions/minute
- **Kernel tuning**: `setup-ec2.sh` configures Linux for high concurrency

---

## 🚨 TROUBLESHOOTING

| Problem                        | Fix                                              |
|--------------------------------|--------------------------------------------------|
| Can't connect to site          | Check EC2 security group allows port 80          |
| Admin login fails              | Re-run `create-admin.js` with correct ADMIN_EMAIL|
| "DynamoDB access denied"       | Ensure IAM role `TreasureHuntEC2Role` is attached|
| App crashes under load         | `pm2 monit` to check RAM; upgrade to t3.xlarge   |
| WebSocket disconnects          | Normal; clients auto-reconnect every 3 seconds   |
| Clues not showing in player    | Check currentTier in admin vs clue's unlockTier  |

---

## 🔐 SECURITY CHECKLIST

- [x] Admin portal at obscure URL (not `/admin`)
- [x] JWT tokens for all API calls
- [x] bcrypt password hashing (10 rounds for players, 12 for admin)
- [x] Rate limiting on all endpoints
- [x] Helmet.js security headers
- [x] CORS restricted to your domain (update ALLOWED_ORIGINS in .env)
- [x] IAM role (no AWS keys stored in code)
- [ ] Add HTTPS via certbot after DNS is configured
- [ ] Restrict SSH (port 22) to your IP only in security group

---

Developed for SECCOM 2025 | Brainware University
Backend: Express.js + AWS DynamoDB + WebSockets
Frontend: Vanilla JS + Tailwind CSS
Hosting: AWS EC2 t3.xlarge + Nginx + PM2
