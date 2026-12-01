# Agent notes

## Desktop versioning

- The desktop app version lives only in `desktop/package.json` (`"version"`); electron-builder, the installers and the in-app updater all read it from there.
- Every update bumps the patch version by 0.0.1 (0.4.2 -> 0.4.3 -> 0.4.4 ...). Do not skip numbers or bump the minor/major version unless asked.
