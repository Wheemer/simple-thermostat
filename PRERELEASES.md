# Trying prereleases

Prereleases are test builds for users who want to help verify fixes before they are promoted to the normal release channel.

If you only want the regular stable version, you do not need to do anything here.

## Marketplace (Home Assistant 2026.11 or newer)

In **Settings > Devices & services > Entities**, search for **Simple Thermostat** and find its Marketplace **Pre-release** switch. Enable the entity if it is disabled, then turn it on. Open Simple Thermostat in **Settings > Marketplace** to check for an update. Turn the switch off when you want to return to stable updates.

## HACS (older Home Assistant versions)

HACS creates a disabled switch entity for each tracked repository. That switch controls whether Home Assistant should include prereleases when checking for updates. This is the standard HACS prerelease mechanism described in the [HACS switch entity documentation](https://www.hacs.xyz/docs/use/entities/switch/).

1. Open **Settings** in Home Assistant.
2. Go to **Devices & services**.
3. Open the **Entities** tab.
4. Search for `simple thermostat`.
5. Find the disabled HACS switch for **Simple Thermostat**.
6. Open the entity and enable it.
7. Turn the switch on.
8. Go back to **HACS**, open the menu for **Simple Thermostat**, and choose **Update information**.
9. Install the offered prerelease update, or use the steps below to select a specific version.

When the switch is on, HACS can offer prerelease versions newer than the latest stable release. When the switch is off, HACS stays on the normal release channel.

## Install a Specific Prerelease

If HACS does not immediately offer the prerelease:

1. Open **HACS**.
2. Open **Simple Thermostat**.
3. Use the menu in the top right.
4. Choose **Redownload**.
5. Choose **Need a different version?** if shown.
6. Select the prerelease version.
7. Download it and refresh Home Assistant.

After installing or changing versions, refresh the dashboard. If the old card is still loaded, clear the browser cache or restart the Home Assistant frontend session.

## Go back to stable

1. Turn the Simple Thermostat HACS prerelease switch off.
2. Open **HACS**.
3. Open **Simple Thermostat**.
4. Redownload the latest stable release.
5. Refresh Home Assistant.
