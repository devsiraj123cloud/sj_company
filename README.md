# Dstravels Fleet Monitoring Platform

A full-stack platform for monitoring and managing a fleet of drivers and vehicles. Features include WhatsApp-based daily report collection (via image OCR with OpenAI), automated call follow-ups (via Plivo), GPS data import, Excel sync, and an admin dashboard.

## Project Structure

```
fd/
├── backend/          # Express + Prisma API server (TypeScript)
├── frontend/         # React admin dashboard (TypeScript)
├── .env.example      # Environment variable template
├── .gitignore
└── README.md
```

## Prerequisites

- Node.js >= 18
- npm >= 8 (workspaces support)

## Quick Start

### 1. Clone & Install

```bash
git clone <repo-url>
cd fd
npm install
```

### 2. Configure Environment

```bash
cp .env.example backend/.env
# Edit backend/.env with your actual credentials
```

### 3. Set Up Database

```bash
npm run db:migrate    # Run Prisma migrations
npm run db:seed       # Seed initial data (admin user, sample vehicles/drivers)
```

### 4. Start Development Servers

```bash
npm run dev:backend   # API on http://localhost:3001
npm run dev:frontend  # Dashboard on http://localhost:3000
```

## Key Features

| Feature | Technology |
|---|---|
| WhatsApp webhook | Meta Cloud API v21.0 |
| AI report extraction | OpenAI GPT-4 Vision |
| Automated calls | Plivo Voice API |
| GPS data import | Excel/XLSX parsing |
| Excel sync | Microsoft Graph API |
| Database | SQLite (dev) / PostgreSQL (prod) |
| Auth | JWT |
| Scheduling | node-cron |

## Default Admin Credentials (Dev)

- **Email:** admin@dstravels.com
- **Password:** Admin@123

> ⚠️ Change these credentials immediately in production.

## API Base URL

```
http://localhost:3001/api
```
