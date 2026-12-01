import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';

import { NAVIGATION, OBJECT } from 'src/constants/universal-identifiers';

export default defineNavigationMenuItem({
  universalIdentifier: NAVIGATION.reservations,
  type: NavigationMenuItemType.OBJECT,
  position: 1,
  parentUniversalIdentifier: NAVIGATION.folder,
  targetObjectUniversalIdentifier: OBJECT.reservation,
});
