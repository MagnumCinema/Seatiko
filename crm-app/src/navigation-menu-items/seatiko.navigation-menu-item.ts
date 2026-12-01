import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';

import { NAVIGATION } from 'src/constants/universal-identifiers';

export default defineNavigationMenuItem({
  universalIdentifier: NAVIGATION.folder,
  type: NavigationMenuItemType.FOLDER,
  name: 'Seatiko',
  icon: 'IconBuildingStore',
  position: 0,
});
