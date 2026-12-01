@echo off
REM CertMasterAI — Start n8n without Docker (npm-based)
REM Requirements: Node.js 18+  (node --version to verify)
REM First run installs n8n globally (~5 min), subsequent runs are fast.

set N8N_USER_FOLDER=%~dp0.n8n
set N8N_BASIC_AUTH_ACTIVE=true
set N8N_BASIC_AUTH_USER=admin
set N8N_BASIC_AUTH_PASSWORD=certmasterai2024
set N8N_PORT=5678
set GENERIC_TIMEZONE=America/New_York
set N8N_ENCRYPTION_KEY=certmasterai-n8n-key-change-in-prod
set EXECUTIONS_DATA_SAVE_ON_ERROR=all
set EXECUTIONS_DATA_SAVE_ON_SUCCESS=last

echo Starting n8n at http://localhost:5678
echo Login: admin / certmasterai2024
echo.
echo After login, import workflows from:
echo   backend\n8n\workflow_1_url_discovery.json
echo   backend\n8n\workflow_2_download.json
echo   backend\n8n\workflow_3_index.json
echo   backend\n8n\workflow_4_quality.json
echo   backend\n8n\workflow_5_monitor.json
echo.
echo Make sure FastAPI backend is running on port 8000 before triggering workflows.
echo.

npx n8n
