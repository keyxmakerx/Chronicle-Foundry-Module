<h1 align="center">Chronicle Sync</h1>

<p align="center">
  <b>Your <a href="https://github.com/keyxmakerx/Chronicle">Chronicle</a> campaign and your Foundry VTT world, kept in step both ways.</b><br>
  Journals, maps, characters, items, shops and the calendar, live while you play.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-6366f1"></a>
  <img alt="Foundry VTT v12 to v14" src="https://img.shields.io/badge/foundry-v12%E2%80%93v14-f97316">
</p>

Write in Chronicle between sessions and run the game in Foundry. Chronicle Sync runs in the GM's Foundry client and keeps the two in step: a change on either side shows up on the other, and what changed in Chronicle while Foundry was closed arrives when the GM next opens the world. Players never need a key of their own.

```mermaid
flowchart LR
  C["Chronicle campaign"] <-->|"live, both ways"| G["GM's Foundry + Chronicle Sync"]
  G -->|"journals, actors, maps, calendar"| W["Foundry world"]
  W --> P["Players"]
```

## What it syncs

<table>
  <tr>
    <td width="50%" valign="top">
      <b>Journals</b><br>
      Chronicle pages become Foundry journal entries. GM-only text and pictures show only on the GM's screen, and nothing is deleted without asking.
    </td>
    <td width="50%" valign="top">
      <b>Maps</b><br>
      Chronicle maps open in Foundry with their pins, drawings, tokens and layers. Fog and hidden pins show only to the GM, players get the smudged picture of a map with shadowed parts, and the GM can hand a map to a character.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Characters, creatures and items</b><br>
      Actors and character pages match field by field, for any game system whose Chronicle package says which Foundry field each one is. Creature pages can become NPC actors in the same way.
    </td>
    <td width="50%" valign="top">
      <b>Calendar and the Sky Clock</b><br>
      Chronicle's date, weather, season, era and moons, with no Foundry calendar module needed. Show it as a thin strip, as an hourglass, or as the Sky Clock, a glass globe holding the world's sky.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Shops, stashes and crafting</b><br>
      Chronicle's shop rooms open in Foundry, and players buy with the character they pick. Stashes move items and money between characters, with the GM approving requests from a chat card. Each hero's crafting (spoils to take, harvest or study, and projects to roll) sits in the Satchel.
    </td>
    <td width="50%" valign="top">
      <b>DM Screen, notebook and NPCs</b><br>
      Chronicle's own DM Screen and players' screen, in a sidebar tab or their own window. Encounters and the scene on that same screen. A notebook for each player. Spotlight, a talking glow and the Chronicle page for NPC tokens, a token's full art when you rest the cursor on it, and Change form for creatures with more than one form.
    </td>
  </tr>
</table>

The **Chronicle Sync** window shows what is linked, what needs attention and the same sync history the owner sees in Chronicle. Each person picks how much the windows move (**Motion**: Full, Calm or Off) and can set keyboard shortcuts under Foundry's **Configure Controls**.

## Install

The module comes from your Chronicle site, not from GitHub. The install URL belongs to one campaign, so Foundry gets the version that campaign's owner chose.

1. In Chronicle, open your campaign, then **Campaign settings → Connections → Open Foundry**. If the Foundry card asks you to turn on Foundry sync first, press **Open Game** and switch it on there.
2. Under **Install in Foundry**, copy the **Module install URL**.
3. In Foundry's setup screen, open **Add-on Modules → Install Module**, paste the URL in **Manifest URL** and press **Install**.

Only whoever runs Foundry installs it. Players get the module from Foundry when they join.

## Connect your world

1. In your world, open **Game Settings → Manage Modules** and turn on **Chronicle Sync**.
2. In Chronicle, on the same Foundry page, find **Connection**, press **Make a connect line** and copy the line.
3. In Foundry, use the **Chronicle Sync** button in the scene controls on the left, then **Open Chronicle Sync**. Paste the line. The checks run by themselves; when they pass, press **Connect and continue**.
4. The setup then offers to bring your world into Chronicle. Nothing is sent until you press **Start Import**, and **Skip setup** leaves it for later.

The connect line holds the address, the API key and the campaign. The key stays in that browser only, so a GM on another browser pastes a line there too.

To choose what syncs, open the **Chronicle Sync** window's **Settings** section, **What syncs** tab. Switch Journals, Maps, Calendar, Characters and Shops on or off. Journals, maps and characters can go both ways, or one way in either direction. The calendar goes both ways or from Chronicle only. Shops always come from Chronicle.

## Updating

When your campaign takes a new version, Foundry offers it under **Add-on Modules** like any other module update. If Foundry offers to change where this module updates from to a GitHub address, decline: the releases there hold nothing Foundry can install, and they ignore your campaign's update choice.

To check an install, open **Game Settings → Configure Settings → Chronicle Sync**, find **Update Source** and press **Open**. It says whether updates come from Chronicle or from GitHub, and **Check Chronicle for updates** tests the address.

## Compatibility

| Foundry VTT | Status |
|-------------|--------|
| v12         | Minimum supported |
| v13         | Supported |
| v14         | Verified |

## Optional modules

- [Monk's Enhanced Journal](https://foundryvtt.com/packages/monks-enhanced-journal): when it is on, new synced journals are marked for it and open in its window, not in Chronicle's page sheet.

## Spell and ability animations

Chronicle's moving tokens work on their own, and so do the spell effects this module draws for Draw Steel. For animations in other systems, GMs usually combine three free Foundry packages. This module does not include or need any of them. Check on each package's page that it supports your Foundry version.

- [Sequencer](https://foundryvtt.com/packages/sequencer) plays effects on the canvas. The other two rely on it.
- [Automated Animations](https://foundryvtt.com/packages/autoanimations) matches an item, spell or attack to an animation, so rolling it plays the effect.
- [JB2A Free (DnD5e)](https://foundryvtt.com/packages/JB2A_DnD5e) is the art: a library of animated effects to pick from. Its licence is [CC BY-NC-SA 4.0](https://github.com/Jules-Bens-Aa/JB2A_DnD5e), so each GM installs it themselves.

Install them in that order, turn on all three under **Manage Modules**, then pick a JB2A effect for an item in Automated Animations. For Draw Steel there is also a [bridge for Automated Animations](https://foundryvtt.com/packages/ds-aa-bridge).

## For the Chronicle operator

<details>
<summary><b>Shipping a new module version</b></summary>

1. **Deploy Chronicle first**, with your usual backup. The module keeps working against an older Chronicle, but a feature that needs a new Chronicle route stays off until Chronicle has it.
2. **Make the release.** On this repo's GitHub page open **Actions → Release → Run workflow**, type the version as `X.Y.Z` (no leading `v`) and run it. It tags `main` and publishes the release; nothing is uploaded by hand.
3. **Pick it up in Chronicle.** Open **Site admin → Game systems & modules**, open this module, press **Check now** on its **Settings** tab, then install the new version from its **Versions** tab.
4. **Each campaign follows its owner's choice**, on **Campaign settings → Connections → Open Foundry**, under **Module version**. **Update automatically** takes the new version at once. **Ask me first** waits until the owner presses **Update to X.Y.Z**. **Stay on one version** changes nothing until the owner picks another version.
5. **Update in Foundry.** Whoever hosts the world opens **Add-on Modules**, updates Chronicle Sync and starts the world again.

Working: the campaign's Foundry page shows the new version as **In Foundry** once the GM's Foundry has reconnected, and **Update Source** in Foundry says **Connected to Chronicle**.

Broken: the version stays old after a restart. Then the campaign is waiting on **Ask me first** or **Stay on one version**, or Foundry still updates from GitHub. If **Update Source** shows a message in red, follow its "What to do" line.

Hand out the campaign's Chronicle URL, never the GitHub one.

</details>

<details>
<summary><b>The package descriptor, for Chronicle integrators</b></summary>

[`chronicle-package.json`](chronicle-package.json) at the repo root tells Chronicle where the manifest sits in the zip, what the per-campaign install URLs look like and that they carry a signed token. Foundry's own rules live here, not in Chronicle's code. A release without the file gets Chronicle's defaults; a broken file makes the install fail.

CI checks it on every pull request and push to `main` with [`tools/check-package-descriptor.mjs`](tools/check-package-descriptor.mjs):

- `schemaVersion` is `1`, `package.kind` is `"foundry-module"` and `package.id` matches `id` in `module.json`
- `package.moduleJsonPath` names a file that exists
- The endpoint templates hold the `{campaign_id}` and `{token}` placeholders
- Every field has the right type

A change to `id` in `module.json` needs the same change to `package.id` in the same commit.

</details>

## Contributing

Bug reports and ideas are welcome as [issues](https://github.com/keyxmakerx/Chronicle-Foundry-Module/issues). How the module works is in [`.ai.md`](.ai.md), the Chronicle API it relies on in [`API-CONTRACT.md`](API-CONTRACT.md), the live checklist in [`TESTING.md`](TESTING.md) and the two-sided sync bench in [`bench/README.md`](bench/README.md).

## License

[MIT](LICENSE).
