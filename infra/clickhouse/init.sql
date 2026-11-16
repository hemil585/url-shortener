CREATE DATABASE IF NOT EXISTS {database:Identifier};
CREATE TABLE IF NOT EXISTS {database:Identifier}.url_clicks
(
    eventId String,
    shortCode String,
    timestamp DateTime64(3, 'UTC'),
    visitorId Nullable(String),
    country LowCardinality(String),
    referrer String,
    device LowCardinality(String),
    browser LowCardinality(String),
    os LowCardinality(String),
    source LowCardinality(String),
    eventVersion UInt8,
    ingestedAt DateTime64(3, 'UTC')
)
ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMM(timestamp)
ORDER BY (shortCode, timestamp, eventId);
