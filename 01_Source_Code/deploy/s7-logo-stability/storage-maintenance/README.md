# ECS storage maintenance

Authorized on 2026-11-27 for the existing ECS. Daily at 03:40 Asia/Shanghai,
with up to ten minutes of jitter and catch-up after downtime.

- Remove Docker build cache unused for 168 hours.
- Remove only FRAME/HR images older than seven days. Resolve the actual current
  and previous releases from `/srv/frame/releases/state` and
  `/srv/heci-hr/deployment.json` on every run. Preserve every container reference,
  including stopped containers, and any image with an unknown tag. Never force
  image removal or prune volumes. Defer if release records are incomplete,
  changed in the last hour, or containers are unhealthy. Recheck before deletion.
- Under the existing backup lock, expire only `snapshot-YYYYMMDDTHHMMSSZ`
  temporary directories in `/var/lib/s7-logo-archive`. Keep all from the last
  seven days and at least the newest two. These are staging copies, not source
  data. Keep all manifest JSON, keys, formal recovery archives, and release
  backups. Successful backup staging is already removed by `cloud-backup.sh`.
- Vacuum archived systemd journals to 14 days and 512 MiB. Active journals and
  application-specific logs retain their existing rotation configuration.
- Existing ten-minute Logo OSS/local-copy cleanup remains enabled.

The current and previous application images remain the local recovery boundary;
routine obsolete application-image cleanup does not upload a new OSS archive.
No OSS object deletion or database restore is part of this service.

The customer snapshot backup has previously failed because live metadata changed
throughout its consistency check. This maintenance bounds abandoned staging
growth; it does not weaken that check or claim to repair snapshot consistency.
Formal local backups must not be removed without their verified offsite recovery
proof and current/previous release protection.

Install `maintenance.py` at `/usr/local/lib/logo-storage-maintenance/maintenance.py`
and the two units under `/etc/systemd/system`. Run the script without `--apply`
to preview, then verify units before enabling the timer. For initial validation,
start the service and check its exit status, journal and running containers.

Inspect: `systemctl list-timers logo-storage-maintenance.timer` and
`journalctl -u logo-storage-maintenance.service`. Disable scheduling with
`systemctl disable --now logo-storage-maintenance.timer`.

Tests: `python3 -m unittest discover -s . -p test_maintenance.py`.
