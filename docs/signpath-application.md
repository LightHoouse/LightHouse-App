# SignPath Foundation application (copy into https://signpath.org/apply)

- **Project name:** Lighthouse
- **Repository:** https://github.com/LightHoouse/LightHouse-App
- **License:** MIT (https://github.com/LightHoouse/LightHouse-App/blob/master/LICENSE)
- **Download page:** https://github.com/LightHoouse/LightHouse-App/releases
- **Artifacts to sign:** Windows NSIS installer `Lighthouse.Setup.<version>.exe` and the unpacked `Lighthouse.exe` / `LighthouseBridge.exe`
- **Build system:** GitHub Actions (`.github/workflows/ci.yml`), triggered by `v*` tags
- **Description:** Lighthouse is a cursor companion for university computer labs. A lab assistant records a tutorial on Windows, and students get step-by-step guidance in the same app: a blue cursor points at the next button using Windows UI Automation. Recording only runs when the assistant presses Record and is shown in the toolbar; students cannot record. Recordings are encrypted on disk.
- **Maintainers:** Lighthouse Team (GitHub organization LightHoouse)
