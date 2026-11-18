Place your licensed `GeoLite2-Country.mmdb` in this directory. It is ignored by Git
and Docker builds. Obtain it through your own MaxMind account; never commit account
credentials or license keys. The existing downloaded file was moved here, not
redownloaded. No application image contains the database.

Compose mounts this directory read-only at `/app/data` in Redirect Service and sets
`GEOIP_DB_PATH=/app/data/GeoLite2-Country.mmdb`. For host development set an absolute
path in `apps/redirect-service/.env`. A missing/corrupt file produces `Unknown` and
never prevents redirects. After replacing the database, restart Redirect Service;
no application rebuild is required. Mounting the directory supports atomic file
replacement without a stale file bind mount.

This product includes GeoLite Data created by MaxMind, available from
https://www.maxmind.com. Follow the current [GeoLite EULA](https://www.maxmind.com/en/geolite/eula)
and [database update requirements](https://support.maxmind.com/knowledge-base/articles/maintain-up-to-date-data).
Keep the data current and remove outdated copies within MaxMind's required period
(currently 30 days after an update). There is no automatic downloader in this project.
