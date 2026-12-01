import { OBJECT } from 'src/constants/universal-identifiers';

// Team roles share one shape: work with every record, never destroy, never touch settings.
// Admin is Twenty's built-in role and stays as it is.
export const teamRole = {
  canUpdateAllSettings: false,
  canAccessAllTools: false,
  canAccessAllAgentChatChannels: false,
  canBeAssignedToUsers: true,
  canBeAssignedToAgents: false,
  canBeAssignedToApiKeys: false,
} as const;

export const ALL_RECORDS = {
  canReadAllRecords: true,
  canUpdateAllRecords: true,
  canSoftDeleteAllRecords: true,
  canDestroyAllRecords: false,
} as const;

export const readOnly = (object: keyof typeof OBJECT) => ({
  objectUniversalIdentifier: OBJECT[object],
  canReadAllRecords: true,
  canUpdateAllRecords: false,
  canSoftDeleteAllRecords: false,
  canDestroyAllRecords: false,
});

export const hidden = (object: keyof typeof OBJECT) => ({
  objectUniversalIdentifier: OBJECT[object],
  canReadAllRecords: false,
  canUpdateAllRecords: false,
  canSoftDeleteAllRecords: false,
  canDestroyAllRecords: false,
});
