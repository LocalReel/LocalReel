# Client experience packages

The distribution lists a default interface, a library-first alternative and an optional extension center. Each package contains one Android experience document and one web route declaration shared by the browser and Electron.

Run these commands in this directory with Python 3.10+, Node.js 22.13+ and the LocalReel plugin CLI on your path. Use a new output directory outside the source tree.

```sh
python build.py --cli localreel-plugin-cli --out ../../build/experience-candidate
node --experimental-strip-types --test selection.test.mjs
```

The builder packs every source through the public CLI, inspects each archive, verifies its pinned SHA-256 and checks component selection for each target. The output contains the archives and an `experiences` directory. The Web and Android clients consume that directory under `vendor/`. Check both copies against the same output before building the clients. A local digest pin provides reproducibility. These development artifacts have no publisher signature.

The host interprets the packaged navigation and route choices using existing screens. Removing a selection stops that entry from loading on the device. The compiled screen code and the bundled recovery catalog stay available. Opening the recovery screen does not require signing in.

- In a browser, open `/?recover-ui=1` at the application origin.
- On desktop, quit the application and relaunch it with `--recover-ui`.
- On Android, open **Interface and recovery** on the connection screen, in Settings or in the profile.

Choose an interface and select **Open LocalReel**. Reinstalling a main interface leaves a removed extension center disabled. Media, account permissions and server packages are unchanged.
