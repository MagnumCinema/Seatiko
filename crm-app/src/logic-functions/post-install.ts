import { CoreApiClient } from 'twenty-client-sdk/core';
import { MetadataApiClient } from 'twenty-client-sdk/metadata';
import { definePostInstallLogicFunction } from 'twenty-sdk/define';

import { DASHBOARD, POST_INSTALL_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';

const DASHBOARD_TITLE = 'Seatiko — обзор';

// A dashboard is a record pointing at a page layout; the app ships the layout, this keeps the record.
const handler = async (): Promise<{ dashboardId: string; pageLayoutId: string }> => {
  const metadata = new MetadataApiClient();
  const { getPageLayouts } = await metadata.query({
    getPageLayouts: { __args: { pageLayoutType: 'DASHBOARD' }, id: true, universalIdentifier: true },
  });
  const layout = getPageLayouts.find((l) => l.universalIdentifier === DASHBOARD.layout);
  if (!layout) throw new Error('Seatiko dashboard layout is not installed');

  const core = new CoreApiClient();
  const { dashboard } = await core.query({
    dashboard: { __args: { filter: { id: { eq: DASHBOARD.record } } }, id: true, pageLayoutId: true },
  });
  if (!dashboard) {
    await core.mutation({
      createDashboard: { __args: { data: { id: DASHBOARD.record, title: DASHBOARD_TITLE, pageLayoutId: layout.id } }, id: true },
    });
  } else if (dashboard.pageLayoutId !== layout.id) {
    await core.mutation({
      updateDashboard: { __args: { id: DASHBOARD.record, data: { title: DASHBOARD_TITLE, pageLayoutId: layout.id } }, id: true },
    });
  }
  return { dashboardId: DASHBOARD.record, pageLayoutId: layout.id };
};

export default definePostInstallLogicFunction({
  universalIdentifier: POST_INSTALL_UNIVERSAL_IDENTIFIER,
  name: 'post-install',
  description: 'Создаёт или чинит запись панели «Seatiko — обзор».',
  timeoutSeconds: 60,
  shouldRunOnVersionUpgrade: true,
  shouldRunSynchronously: true,
  handler,
});
