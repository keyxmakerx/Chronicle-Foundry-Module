/**
 * What is in vendor/chronicle/: each copy's engine, its path in Chronicle and
 * the first 12 hex characters of its sha256. Written by
 * tools/refresh-vendor.mjs, never by hand; tools/test-vendor-manifest.mjs
 * checks it against the files.
 */
export const VENDOR_MANIFEST = Object.freeze({
  "cutscene_engine.js": { engine: "cutscenes", source: "static/js/cutscene_engine.js", digest: "dcdcfb31880e" },
  "core.js": { engine: "effects", source: "static/js/fx/core.js", digest: "cdf1420f8a14" },
  "score.js": { engine: "effects", source: "static/js/fx/score.js", digest: "d6284dbe8687" },
  "bodies.js": { engine: "effects", source: "static/js/fx/bodies.js", digest: "7b46f9e94401" },
  "sound.js": { engine: "effects", source: "static/js/fx/sound.js", digest: "972d8567b64d" },
  "stage.js": { engine: "effects", source: "static/js/fx/stage.js", digest: "01e7aa4c452d" },
  "ladder.js": { engine: "effects", source: "static/js/fx/ladder.js", digest: "80176931b79f" },
  "cutscene_fx.js": { engine: "effects", source: "static/js/fx/cutscene_fx.js", digest: "49e0dcdc9397" },
  "gl_shared.js": { engine: "sky", source: "static/js/widgets/gl_shared.js", digest: "58a97f609643" },
  "shop_room.js": { engine: "shop", source: "static/js/widgets/shop_room.js", digest: "7daf8fe6d37d" },
  "shop_room_counter.js": { engine: "shop", source: "static/js/widgets/shop_room_counter.js", digest: "52b370c18113" },
  "shop_room_icons.js": { engine: "shop", source: "static/js/widgets/shop_room_icons.js", digest: "c20c1dbc2311" },
  "shop_room_keeper.js": { engine: "shop", source: "static/js/widgets/shop_room_keeper.js", digest: "948ecfe7e3ca" },
  "shop_room_paper.js": { engine: "shop", source: "static/js/widgets/shop_room_paper.js", digest: "58550cb3b961" },
  "shop_room_parts_buildings.js": { engine: "shop", source: "static/js/widgets/shop_room_parts_buildings.js", digest: "487d24675a5f" },
  "shop_room_parts_places.js": { engine: "shop", source: "static/js/widgets/shop_room_parts_places.js", digest: "b6f7f2e14c95" },
  "shop_room_parts_strange.js": { engine: "shop", source: "static/js/widgets/shop_room_parts_strange.js", digest: "56c06195d21a" },
  "shop_room_parts_trades.js": { engine: "shop", source: "static/js/widgets/shop_room_parts_trades.js", digest: "118bc019657c" },
  "sky_2d.js": { engine: "sky", source: "static/js/widgets/sky_2d.js", digest: "070b648dc9c1" },
  "sky_events.js": { engine: "sky", source: "static/js/widgets/sky_events.js", digest: "c5abd6cb9b37" },
  "sky_gl.js": { engine: "sky", source: "static/js/widgets/sky_gl.js", digest: "35c9db3e37e0" },
  "sky_looks.js": { engine: "sky", source: "static/js/widgets/sky_looks.js", digest: "f82fb0b6a42b" },
  "sky_moon.js": { engine: "sky", source: "static/js/widgets/sky_moon.js", digest: "2a530ca4278a" },
  "sky_pane.js": { engine: "sky", source: "static/js/widgets/sky_pane.js", digest: "6d2fd91f4ff8" },
  "sky_shaders.js": { engine: "sky", source: "static/js/widgets/sky_shaders.js", digest: "57b3c575f03b" },
  "sky_world.js": { engine: "sky", source: "static/js/widgets/sky_world.js", digest: "e906b18ebcb2" },
  "crafting_lib.js": { engine: "crafting", source: "internal/plugins/crafting/static/js/crafting_lib.js", digest: "a676d711de88" },
  "crafting_tray.js": { engine: "crafting", source: "internal/plugins/crafting/static/js/crafting_tray.js", digest: "0aa68e6e69e1" },
  "crafting_block.js": { engine: "crafting", source: "internal/plugins/crafting/static/js/crafting_block.js", digest: "8b4806df733c" },
  "crafting.css": { engine: "crafting", source: "internal/plugins/crafting/static/css/crafting.css", digest: "9026584998ec" },
  "spoils.css": { engine: "crafting", source: "internal/plugins/crafting/static/css/spoils.css", digest: "eed01b5e6662" },
  "dice_tray_art.js": { engine: "dice", source: "internal/plugins/rolls/static/js/dice_tray_art.js", digest: "3f176a43fca6" },
  "dice_tray_core.js": { engine: "dice", source: "internal/plugins/rolls/static/js/dice_tray_core.js", digest: "837551f7c8a5" },
  "three-dice.min.js": { engine: "dice", source: "static/vendor/three-dice.min.js", digest: "1158301b5105" },
  "map_pin_looks.js": { engine: "maps", source: "internal/plugins/maps/static/js/map_pin_looks.js", digest: "a73804c65f09" },
});
