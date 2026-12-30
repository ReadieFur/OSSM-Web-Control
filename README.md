# OSSM Web Control
A web application that allows you to control your [OSSM (Open Source Sex Machine)](https://github.com/KinkyMakers/OSSM-hardware) device over Bluetooth from your browser on [all major devices](#compatibility--features).  
It is **accessible at [ossm-web.forestpuppy.pet](https://ossm-web.forestpuppy.pet/)** and can be installed to your device from there for offline use.  
<small>*Now [officially listed on the R&D community projects site](https://researchanddesire.github.io/community-mods/projects/ossm/ossm-web-control/)!*</small>

> [!WARNING]
> As per official OSSM notices, **use BLE controls at your own risk**.  
> The author is not liable for any personal injury, hardware damage, or malfunction that may occur. You choose to use this application entirely of your own accord.

> [!IMPORTANT]
> **Firmware Requirement:**  
> Please ensure your OSSM is running one of the following:
> - OSSM Official **v1.0.50 or newer**  
>   _You can update your device using the official [OSSM Web Flasher](https://docs.researchanddesire.com/ossm/tools/web-flasher)_
> - OSSM Lite ([New-Protocols](https://github.com/fray-d/OSSM-Lite/tree/New-Protocols) branch)
>
> - OpenValence **v0.1.86 pre or newer**  
>   Requires first-time setup to be completed in the Phosphor client  
>   _You can update you device on the [OpenValence Web Flasher](https://openvalence.org/flash/)_  

> [Overview](#ossm-web-control) • [Previews](#preview) • [Features](#compatibility--features) • [Contributing](#contributing) • [Developer Quickstart](#developer-quickstart)  

<hr>
<a id="preview"></a>
<table align="center">
    <tr>
        <td align="center" width="50%">
            <b>Speed & Range Control</b><br>
            <img src="docs/Live00000409_V1-0001.gif" width="400" alt="Desktop Speed & Range Control">
        </td>
        <td align="center" width="50%">
            <b>Portrait UI</b><br>
            <img src="docs/iPhone_Portrait.gif" width="200" alt="Mobile Portrait UI">
        </td>
    </tr>
    <tr>
        <td align="center" width="50%">
            <b>Pattern Support</b><br>
            <img src="docs/Live00001607_V1-0002.gif" width="400" alt="Desktop Pattern Control">
        </td>
        <td align="center" width="50%">
            <b>Landscape UI</b><br>
            <img src="docs/iPhone_Landscape.gif" width="400" alt="Mobile Landscape UI">
        </td>
    </tr>
</table>

## Compatibility & Features  
A quick overview on what this application supports and what is to come!  

> **Legend:** ✅ Working | ⚠️ Issue | ⬜ Planned | 🛑 Cancelled

<!-- Using custom HTML here since GitHub's default markup styling isn't quite adequate for what I wanted to do here -->
<ul style="list-style-type: none; padding-left: 0;">
    <li><b>Supported platforms:</b> Any BLE capable browser!
        <ul style="list-style-type: none; padding-left: 1.5em;">
            <li>✅ <b>Desktop:</b> Any Chromium-based browser <i>(Chrome, Edge, Brave)</i></li>
            <li>✅ <b>Android:</b> Google Chrome</li>
            <li>✅ <b>iOS:</b> <a href="https://apps.apple.com/app/id6761301368">beacio extension</a> or <a href="https://apps.apple.com/app/id1492822055">Bluefy browser</a>
            <br><i style="padding-left: 1.5em;">(If using beacio, ensure <code>Settings → Apps → Safari → Extensions → beacio → Permissions → Other Websites</code> is set to <code>Allow</code>)</i>
            </li>
        </ul>
    </li>
    <li><b>Supported firmwares:</b>
        <ul style="list-style-type: none; padding-left: 1.5em;">
            <li>✅ <b><a href="https://docs.researchanddesire.com/ossm/tools/web-flasher">OSSM Official</a> by R&D:</b> This is the original shipped firmware</li>
            <li>✅ <b><a href="https://github.com/fray-d/OSSM-Lite/tree/New-Protocols">OSSM Lite</a> by Fray-d <small><i>(New-Protocols branch)</i></small>:</b> Lower latency & live motor configuration</li>
            <li>✅ <b><a href="https://openvalence.org/">OpenValence</a> by AtlanticTM:</b> Highly advanced firmware but requires a hardware mod</li>
            <li>⬜ <b><a href="https://github.com/ossm-rs/ossm">OSSM RS</a>:</b> Rust implementation of the OSSM firmware</li>
        </ul>
    </li>
    <li style="margin-top: 0.5em;"><b>Control Features:</b>
        <ul style="list-style-type: none; padding-left: 1.5em;">
            <li>✅ Speed and range adjustments</li>
            <li>✅ Custom patterns & sensation</li>
            <li>⬜ Absolute positioning</li>
        </ul>
    </li>
    <li style="margin-top: 0.5em;"><b>Safety & Reliability:</b>
        <ul style="list-style-type: none; padding-left: 1.5em;">
            <li>✅ <b>Emergency stop:</b> Immediately halts all movement</li>
            <li>✅ <b>Recalibration:</b> Allows re-homing of the rail</li>
            <li>✅ Automatic state handling</li>
        </ul>
    </li>
    <li style="margin-top: 0.5em;"><b>Extras:</b>
        <ul style="list-style-type: none; padding-left: 1.5em;">
            <li>✅ <b>Offline mode:</b> Installable as an app (PWA) on supported devices</li>
            <li>⬜ Remote session sharing</li>
            <li>🛑 External app syncing <i>(e.g., VRChat integration)</i><sup id="ref-1"><a href="#ref-1"> [1]</a></sup></li>
        </ul>
    </li>
</ul>
<p id="ref-1"><sub><sup>1</sup> Cancelled due to adding support for OpenValence, use Valence + Phosphor client instead.</sub></p>

## Contributing

Contributions are welcomed and encouraged! If you run into any issues, have feedback, or want to suggest improvements, feel free to open an issue or submit a pull request on the [GitHub repository](https://github.com/ReadieFur/OSSM-Web-Control/).  

There is a [Discord thread here](https://discord.com/channels/559409652425687041/1555768529335091210) if you would like to follow that is used for discussion on the project and dev-log updates.  

> [!TIP]
> **Reporting Connection Issues:**  
> If you encounter bugs specifically related to Bluetooth/BLE connectivity, please report them on the [OSSM-BLE-Web repository](https://github.com/ReadieFur/OSSM-BLE-Web).

Finding and fixing bugs helps make the application safer and more reliable for everyone!

## Developer Quickstart  

> [!NOTE]
> **Architecture Overview:**  
> - **Architecture:** Single Page Application (SPA) with routing/state managed via `ViewManager`.
> - **Hardware Abstraction:** Devices implement the `OssmProvider` abstract class, which the UI interacts with to read/set state.
> - **BLE Core:** Low-level Bluetooth logic resides in the `OSSM-BLE-Web` submodule.

```sh
# Clone the repository along with all submodules
git clone --recurse-submodules https://github.com/ReadieFur/OSSM-Web-Control.git
cd OSSM-Web-Control

# Install dependencies and start local dev server
npm install
npm run dev -- --open
```
