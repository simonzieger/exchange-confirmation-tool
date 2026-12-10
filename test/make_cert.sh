#!/bin/sh
# Creates a self-signed TEST certificate (password: test123). Never use it for real documents.
set -e
mkdir -p test/cert
cd test/cert
openssl req -x509 -newkey rsa:2048 -keyout key.pem -out cert.pem -days 730 -nodes \
  -subj "/CN=Test Signer/O=Example Host University/emailAddress=test@example.edu" 2>/dev/null
openssl pkcs12 -export -legacy -inkey key.pem -in cert.pem -out test.p12 -passout pass:test123 2>/dev/null \
  || openssl pkcs12 -export -inkey key.pem -in cert.pem -out test.p12 -passout pass:test123
rm -f key.pem cert.pem
echo "test/cert/test.p12 created (password: test123)"
