/**
 * Chronicle's pin kinds with the icon and colour Foundry draws each in. The
 * colours and Font Awesome icons are Chronicle's own defaults for the kind
 * (its KindDefaults), so a pin made here looks like one made there. Treasure
 * is pink and the party rust, not amber: amber marks what only the Director
 * sees.
 */
export const PIN_ICONS = {
  location: { icon: 'icons/svg/village.svg', color: '#1D4ED8', faIcon: 'fa-location-dot' },
  city:     { icon: 'icons/svg/castle.svg',  color: '#334155', faIcon: 'fa-chess-rook' },
  town:     { icon: 'icons/svg/house.svg',   color: '#166534', faIcon: 'fa-house' },
  party:    { icon: 'icons/svg/combat.svg',  color: '#9A3412', faIcon: 'fa-flag' },
  danger:   { icon: 'icons/svg/skull.svg',   color: '#991B1B', faIcon: 'fa-skull' },
  treasure: { icon: 'icons/svg/chest.svg',   color: '#9D174D', faIcon: 'fa-gem' },
  quest:    { icon: 'icons/svg/book.svg',    color: '#5B21B6', faIcon: 'fa-book-open' },
  note:     { icon: 'icons/svg/eye.svg',     color: '#115E59', faIcon: 'fa-map-pin' },
};
