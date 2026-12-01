import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';

import { NAVIGATION, VIEW } from 'src/constants/universal-identifiers';

export default defineNavigationMenuItem({
  universalIdentifier: NAVIGATION.leads,
  type: NavigationMenuItemType.VIEW,
  name: 'Продажи',
  icon: 'IconTargetArrow',
  position: 3,
  parentUniversalIdentifier: NAVIGATION.folder,
  viewUniversalIdentifier: VIEW.salesFunnel,
});
