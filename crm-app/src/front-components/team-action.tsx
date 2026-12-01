// Building blocks of the team's action buttons (TWENTY_PLAN T3); each button's front component file
// wraps one of them with its action key.
import { useState } from 'react';
import { RestApiClient } from 'twenty-client-sdk/rest';
import { closeSidePanel, CommandModal, enqueueSnackbar, useSelectedRecordIds } from 'twenty-sdk/front-component';
import { MainButton } from 'twenty-ui/components/input';
import { Textarea } from 'twenty-ui/primitives/input';
import { Text } from 'twenty-ui/primitives/typography';
import { useTheme } from 'twenty-ui/theme';

import { type ActionKey, type ActionResponse, errorText, TEAM_ACTIONS } from 'src/actions/team-actions';

const LETTER_NOTE: Record<string, string> = {
  sent: 'Письмо владельцу отправлено. ',
  no_mailbox: 'Письмо владельцу не отправлено: подключите Gmail. ',
  no_address: 'У ресторана нет email — письмо не отправлено. ',
  failed: 'Письмо владельцу не ушло. ',
};

/** Sends the action through the app's seatiko-action function; throws the reason in Russian. */
async function runAction(key: ActionKey, recordId: string, reason = '') {
  const answer = await new RestApiClient().post<ActionResponse>('/s/seatiko/action', { action: TEAM_ACTIONS[key].action, recordId, reason });
  if (!answer.ok) throw new Error(errorText(answer.error));
  const letter = answer.email && key !== 'replySupport' ? LETTER_NOTE[answer.email] : '';
  await enqueueSnackbar({ message: `${TEAM_ACTIONS[key].done}. ${letter}Карточка обновится за несколько секунд.`, variant: answer.email === 'failed' ? 'warning' : 'success' });
}

/** A button that asks for confirmation, then acts on the selected record. */
export function confirmAction(key: ActionKey) {
  const ConfirmAction = () => {
    const [recordId] = useSelectedRecordIds();
    const a = TEAM_ACTIONS[key];
    return <CommandModal title={`${a.label}?`} subtitle={a.question} confirmButtonText={a.label} confirmButtonAccent={a.danger ? 'danger' : 'blue'} execute={() => runAction(key, recordId)} />;
  };
  return ConfirmAction;
}

/** A side panel with a reason (or comment) field and the action button. */
export function reasonAction(key: ActionKey) {
  const ReasonAction = () => {
    const theme = useTheme();
    const [recordId] = useSelectedRecordIds();
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const a = TEAM_ACTIONS[key];
    const missing = a.reason === 'required' && !reason.trim();

    const submit = async () => {
      setSaving(true);
      setError('');
      try {
        await runAction(key, recordId, reason);
        await closeSidePanel();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setSaving(false);
      }
    };

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: theme.spacing[3], padding: theme.spacing[4] }}>
        <Text weight="medium">{a.label}</Text>
        <Text color="secondary">{a.question}</Text>
        <label style={{ display: 'flex', flexDirection: 'column', gap: theme.spacing[1] }}>
          <Text size="sm" color="secondary">
            {a.reason === 'required' ? 'Причина' : 'Комментарий для владельца (необязательно)'}
          </Text>
          <Textarea value={reason} onValueChange={setReason} rows={4} autoResize maxRows={10} disabled={saving} aria-label={a.reason === 'required' ? 'Причина' : 'Комментарий'} />
        </label>
        {error ? (
          <Text role="alert" style={{ color: theme.font.color.danger }}>
            {error}
          </Text>
        ) : null}
        <MainButton color={a.danger ? 'danger' : 'accent'} disabled={!recordId || missing || saving} loading={saving} onClick={() => void submit()}>
          {a.label}
        </MainButton>
      </div>
    );
  };
  return ReasonAction;
}
