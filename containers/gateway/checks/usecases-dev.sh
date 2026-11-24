#!/bin/sh
# App-development checks for the dev tag. Runs INSIDE the container as user 1001 in /data/work. Prints PASS/FAIL.
cd /data/work || exit 1
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1: $2"; FAILED=1; }
FAILED=0

# Node app: an HTTP server with a dependency from npm, started and called.
mkdir -p node-app && cd node-app && npm init -y >/dev/null 2>&1 && npm install --no-audit --no-fund express@5 >/dev/null 2>&1 \
  && printf "const e=require('express');const a=e();a.get('/',(q,r)=>r.json({ok:true}));a.listen(3005)\n" > index.js \
  && (node index.js & echo $! > pid) && sleep 2 && curl -fsS http://127.0.0.1:3005/ | grep -q '"ok":true' \
  && pass "Node app (npm install, express, run, HTTP)" || fail "Node app" "error"
kill "$(cat pid 2>/dev/null)" 2>/dev/null; cd /data/work

# React app: Vite + React, installed and built for production.
mkdir -p react-app/src && cd react-app && cat > package.json <<'EOF'
{ "name": "react-app", "private": true, "type": "module", "scripts": { "build": "vite build" } }
EOF
cat > index.html <<'EOF'
<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>
EOF
cat > src/main.jsx <<'EOF'
import React from 'react'; import { createRoot } from 'react-dom/client';
createRoot(document.getElementById('root')).render(<h1>IEC Husaini</h1>);
EOF
printf "import react from '@vitejs/plugin-react';export default { plugins: [react()] };\n" > vite.config.js
npm install --no-audit --no-fund react@19 react-dom@19 vite@6 @vitejs/plugin-react@4 >/dev/null 2>&1 && npm run build >/dev/null 2>&1 \
  && ls dist/assets/*.js >/dev/null 2>&1 && pass "React app (Vite build)" || fail "React app" "build"
cd /data/work

# pnpm through corepack.
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm --version >/dev/null 2>&1 && pass "pnpm (corepack)" || fail "pnpm" "missing"

# .NET: a console app and a web API, built and run.
export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
dotnet new console -o dn-console >/dev/null 2>&1 && dotnet run --project dn-console 2>/dev/null | grep -q "Hello, World!" \
  && pass ".NET console app (new, build, run)" || fail ".NET console" "error"
dotnet new webapi -o dn-api >/dev/null 2>&1 && dotnet build dn-api -c Release >/dev/null 2>&1 \
  && pass ".NET web API (new, build)" || fail ".NET web API" "build"

# Python app: its own virtual environment in /data, a dependency from PyPI, run.
python3 -m venv pyapp && ./pyapp/bin/pip install --quiet flask==3.1.1 >/dev/null 2>&1 \
  && ./pyapp/bin/python -c "import flask; print('ok')" | grep -q ok && pass "Python app (own venv, pip, flask)" || fail "Python app" "error"

# Git and build tools.
git init -q g && cd g && git -c user.email=t@example.test -c user.name=t commit -q --allow-empty -m x && cd .. && pass "git" || fail "git" "error"
printf 'int main(){return 0;}' > c.c && cc c.c -o c && ./c && pass "C build tools (gcc)" || fail "gcc" "error"

# Cloud CLIs answer.
gcloud --version >/dev/null 2>&1 && pass "Google Cloud CLI" || fail "gcloud" "error"
aws --version >/dev/null 2>&1 && pass "AWS CLI" || fail "aws" "error"
az version >/dev/null 2>&1 && pass "Azure CLI" || fail "az" "error"

[ "$(id -u)" = 1001 ] && pass "Runs as user 1001" || fail "user" "$(id -u)"
[ "$AGENTKUBEAPP_FLAVOUR" = dev ] && pass "Reports flavour dev" || fail "flavour" "$AGENTKUBEAPP_FLAVOUR"
echo
[ $FAILED = 0 ] && echo "ALL PASSED" || echo "SOME FAILED"
