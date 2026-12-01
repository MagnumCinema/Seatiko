import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';

import { NAVIGATION, OBJECT } from 'src/constants/universal-identifiers';

export default defineNavigationMenuItem({
  universalIdentifier: NAVIGATION.staffShifts,
  type: NavigationMenuItemType.OBJECT,
  position: 2,
  parentUniversalIdentifier: NAVIGATION.folder,
  targetObjectUniversalIdentifier: OBJECT.staffShift,
});
