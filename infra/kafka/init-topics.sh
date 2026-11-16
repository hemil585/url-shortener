#!/bin/sh
set -eu
/opt/kafka/bin/kafka-topics.sh --bootstrap-server kafka:9092 --create --if-not-exists \
  --topic url.clicks --partitions 6 --replication-factor 1 \
  --config retention.ms=604800000
