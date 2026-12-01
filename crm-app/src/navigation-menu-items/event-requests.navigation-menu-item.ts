import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';

import { NAVIGATION, OBJECT } from 'src/constants/universal-identifiers';

export default defineNavigationMenuItem({
  universalIdentifier: NAVIGATION.eventRequests,
  type: NavigationMenuItemType.OBJECT,
  position: 3,
  parentUniversalIdentifier: NAVIGATION.folder,
  targetObjectUniversalIdentifier: OBJECT.eventRequest,
});
