#!/usr/bin/env bash
# CertMasterAI — Start n8n without Docker (npm-based)
# Requirements: Node.js 18+  (node --version to verify)

export N8N_USER_FOLDER="$(dirname "$0")/.n8n"
export N8N_BASIC_AUTH_ACTIVE=true
export N8N_BASIC_AUTH_USER=admin
export N8N_BASIC_AUTH_PASSWORD=certmasterai2024
export N8N_PORT=5678
export GENERIC_TIMEZONE=America/New_York
export N8N_ENCRYPTION_KEY=certmasterai-n8n-key-change-in-prod
export EXECUTIONS_DATA_SAVE_ON_ERROR=all
export EXECUTIONS_DATA_SAVE_ON_SUCCESS=last

echo "Starting n8n at http://localhost:5678"
echo "Login: admin / certmasterai2024"
echo ""
echo "After login, import workflows from backend/n8n/*.json"
echo "Make sure FastAPI backend is running on port 8000 first."
echo ""

npx n8n
