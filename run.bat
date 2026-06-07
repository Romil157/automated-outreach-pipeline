@echo off
set "DOMAIN=%~1"
if "%DOMAIN%"=="" set "DOMAIN=stripe.com"

echo Starting pipeline with seed domain: %DOMAIN%
node index.js "%DOMAIN%"
