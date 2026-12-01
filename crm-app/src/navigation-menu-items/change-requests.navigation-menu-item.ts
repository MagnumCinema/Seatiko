import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';

import { NAVIGATION, VIEW } from 'src/constants/universal-identifiers';

export default defineNavigationMenuItem({
  universalIdentifier: NAVIGATION.changeRequests,
  type: NavigationMenuItemType.VIEW,
  name: 'Модерация',
  icon: 'IconShieldCheck',
  position: 1,
  parentUniversalIdentifier: NAVIGATION.folder,
  viewUniversalIdentifier: VIEW.moderationQueue,
});
