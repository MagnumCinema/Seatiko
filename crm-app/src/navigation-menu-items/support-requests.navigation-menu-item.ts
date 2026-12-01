import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';

import { NAVIGATION, VIEW } from 'src/constants/universal-identifiers';

export default defineNavigationMenuItem({
  universalIdentifier: NAVIGATION.supportRequests,
  type: NavigationMenuItemType.VIEW,
  name: 'Поддержка',
  icon: 'IconLifebuoy',
  position: 2,
  parentUniversalIdentifier: NAVIGATION.folder,
  viewUniversalIdentifier: VIEW.supportQueue,
});
