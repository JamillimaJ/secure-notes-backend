#!/bin/bash
# Runs once on first initialization of an empty MongoDB data volume.
# Creates a least-privilege readWrite application user for Mongoose.
set -euo pipefail

: "${MONGO_APP_USER:?}" "${MONGO_APP_PASSWORD:?}" "${MONGO_DB:?}"

mongosh --quiet \
  -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" \
  --authenticationDatabase admin \
  "$MONGO_DB" --eval '
    db.createUser({
      user: process.env.MONGO_APP_USER,
      pwd: process.env.MONGO_APP_PASSWORD,
      roles: [{ role: "readWrite", db: process.env.MONGO_DB }],
    });
    print("Created least-privilege MongoDB user for " + process.env.MONGO_DB);
  '
