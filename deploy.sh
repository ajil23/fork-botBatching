#!/bin/bash
set -e

echo "Pulling latest changes..."
git pull origin main

echo "Stopping container..."
docker-compose down

echo "Rebuilding image..."
docker-compose build --no-cache

echo "Starting container..."
docker-compose up -d

echo "Deployment complete! Showing logs..."
sleep 3
docker-compose logs --tail=50