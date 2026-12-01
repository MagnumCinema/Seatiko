import { CoreApiClient } from 'twenty-client-sdk/core';
import { MetadataApiClient } from 'twenty-client-sdk/metadata';
import { definePostInstallLogicFunction } from 'twenty-sdk/define';

import { DASHBOARD, POST_INSTALL_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';

const DASHBOARD_TITLE = 'Seatiko — обзор';

// A dashboard is a record pointing at a page layout: the app ships the layout, this keeps one record for it.
const handler = async (): Promise<{ dashboardId: string; pageLayoutId: string }> => {
  const metadata = new MetadataApiClient();
  const { getPageLayouts } = await metadata.query({
    getPageLayouts: { __args: { pageLayoutType: 'DASHBOARD' }, id: true, universalIdentifier: true },
  });
  const layout = getPageLayouts.find((l) => l.universalIdentifier === DASHBOARD.layout);
  if (!layout) throw new Error('Seatiko dashboard layout is not installed');

  const core = new CoreApiClient();
  const { dashboards } = await core.query({
    dashboards: { __args: { filter: { pageLayoutId: { eq: layout.id } } }, edges: { node: { id: true } } },
  });
  const existing = dashboards?.edges[0]?.node.id;
  if (existing) return { dashboardId: existing, pageLayoutId: layout.id };
  const { createDashboard } = await core.mutation({
    createDashboard: { __args: { data: { title: DASHBOARD_TITLE, pageLayoutId: layout.id } }, id: true },
  });
  if (!createDashboard?.id) throw new Error('Twenty did not create the Seatiko dashboard');
  return { dashboardId: createDashboard.id, pageLayoutId: layout.id };
};

export default definePostInstallLogicFunction({
  universalIdentifier: POST_INSTALL_UNIVERSAL_IDENTIFIER,
  name: 'post-install',
  description: 'Создаёт запись панели «Seatiko — обзор», если её нет.',
  timeoutSeconds: 60,
  shouldRunOnVersionUpgrade: true,
  shouldRunSynchronously: true,
  handler,
});
