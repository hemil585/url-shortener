# @repo/messaging

Shared KafkaJS client configuration, versioned click-event validation, and a bounded publisher. Imports never open network connections. Redirect Service creates one publisher in its process entrypoint; Analytics Service owns its consumer lifecycle. Configuration is supplied by each service rather than loaded from this package's `.env`.

`createClickPublisher(config, logger)` returns `start()`, synchronous `enqueue(event)`, `flush()`, `close()` and internal `stats()`. Start once per process. Enqueue validates and snapshots events, counting both queued and in-flight events against capacity. Only one connect/send runs at a time. Full queues drop newest events; failed/ambiguous batches are dropped after KafkaJS's bounded retries. Normal flushes use up to the configured batch size; the timer sends remaining partial batches. Closing stops enqueues, drains within three seconds, disconnects within one second, and accounts for abandoned events.

Kafka records use `url.clicks`, `acks=-1`, and eventId as key, spreading independent events across partitions. Only acknowledged sends increment acknowledged metrics. Memory events can be lost on crashes; ambiguous retries can duplicate delivery. This is best-effort analytics, not exactly-once delivery. Future durable ingestion must handle eventId duplicates. No credentials or raw Kafka errors are logged.

`clickEventSchema` is a strict version-1 contract. It requires a UUID, short code, millisecond UTC timestamp and link/qr source. Optional metadata is bounded and sanitized. Redirect currently emits only an optional referrer origin; visitorId, country and User-Agent are absent. No destination, IP address, cookie or auth field is allowed. Consumers reject invalid/oversized records without logging payloads.

Topic provisioning is explicit through `docker compose run --rm kafka-init`; see the root README for the six-partition, single-broker, seven-day development defaults, network listeners and delivery limitations. The Analytics consumer currently validates only and commits no offsets, allowing retained-event replay after restart. This package performs no ClickHouse writes and exposes no metrics endpoint.
