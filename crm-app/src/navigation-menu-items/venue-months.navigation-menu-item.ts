import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';

import { NAVIGATION, OBJECT } from 'src/constants/universal-identifiers';

export default defineNavigationMenuItem({
  universalIdentifier: NAVIGATION.venueMonths,
  type: NavigationMenuItemType.OBJECT,
  position: 4,
  parentUniversalIdentifier: NAVIGATION.folder,
  targetObjectUniversalIdentifier: OBJECT.venueMonth,
});
