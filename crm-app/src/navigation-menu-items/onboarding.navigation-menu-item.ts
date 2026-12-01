import { defineNavigationMenuItem, NavigationMenuItemType } from 'twenty-sdk/define';

import { NAVIGATION, VIEW } from 'src/constants/universal-identifiers';

export default defineNavigationMenuItem({
  universalIdentifier: NAVIGATION.onboarding,
  type: NavigationMenuItemType.VIEW,
  name: 'Подключение ресторанов',
  icon: 'IconLayoutKanban',
  position: 0,
  parentUniversalIdentifier: NAVIGATION.folder,
  viewUniversalIdentifier: VIEW.onboardingKanban,
});
