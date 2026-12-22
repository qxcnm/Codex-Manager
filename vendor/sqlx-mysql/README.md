# SQLx MySQL driver backport

The root workspace uses this copy for the optional MySQL backend. SeaORM 1.1
uses SQLx 0.8, which pins its drivers to the same patch version. The registry
release of this driver requires `rsa 0.9`, affected by
[GHSA-c38w-74pg-36hr](https://github.com/advisories/GHSA-c38w-74pg-36hr).

The source, normalized manifest and both licenses come from
[sqlx-mysql 0.8.6](https://crates.io/crates/sqlx-mysql/0.8.6)
(archive SHA-256 `aa003f0038df784eb8fecbbac13affe3da23b45194bd57dba231c8f48199c526`).
The backport changes `Cargo.toml` and `src/connection/auth.rs`. Trailing
spaces were also removed from one SQL line in `src/testing/mod.rs`.
The RSA public-key encryption call follows
[SQLx 0.9.1](https://github.com/transact-rs/sqlx/blob/30f4eae0793ecaafbf6808623c84ff57e8001222/sqlx-mysql/src/connection/auth.rs)
with the stable `rsa 0.10` API. The separate `sha1-oaep` dependency keeps
the MySQL OAEP digest compatible with that API while leaving the 0.8 password
scramblers and TLS behavior unchanged.

Remove the workspace patch, this directory and its Dockerfile copies when
the selected SQLx driver supports `rsa >= 0.10` upstream. Refresh the lockfile,
check `cargo tree --locked -p codexmanager-service --features storage-mysql -i rsa`
and run the storage tests with the `mysql` feature.
