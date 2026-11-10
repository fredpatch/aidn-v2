import { useId, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '../../../../components/ui/button';
import { Input } from '../../../../components/ui/input';
import { Modal } from '../../../../components/ui/modal';
import { MeetingNegotiationCard } from '../../../../components/meetings/MeetingNegotiationCard';
import { fetchEligibleTeamMembers } from '../../../../lib/api/dossier-teams.api';
import { scheduleWorkflowMeeting } from '../../../../lib/api/preliminary-workflow.api';
import { markMeetingStatus, rescheduleMeeting } from '../../../../lib/api/meetings.api';
import { api } from '../../../../lib/axios';
import { queryKeys } from '../../../../lib/react-query/queryKeys';
import {
  isOperationallyConfirmed,
  type MeetingNegotiationView,
} from '../../../../lib/api/meetings.types';
import type { WorkflowMeeting } from '../../../../lib/api/preliminary-workflow.types';
import { formatWorkflowDate } from './WorkflowEvidence';
import type { usePreliminaryWorkflow } from '../hooks/usePreliminaryWorkflow';

export const WORKFLOW_MEETING_LABELS: Record<string, string> = {
  scheduled: 'Planifiée',
  held: 'Tenue',
  no_show: 'Absence / non tenue',
  file_cancelled: 'Annulée',
  rescheduled: 'Ancienne proposition reprogrammée',
};
const CONFIRMATION_LABELS: Record<string, string> = {
  confirmed: 'Confirmée par le postulant',
  awaiting_applicant: 'Confirmation du postulant attendue',
  awaiting_dn: 'Contre-proposition à traiter',
  not_required: 'Confirmation non requise',
};
type WorkflowCommand = ReturnType<typeof usePreliminaryWorkflow>['run'];
export function WorkflowMeetingSection({
  title,
  type,
  meeting,
  history = [],
  phaseId,
  canSchedule,
  canManage,
  busy,
  run,
  refresh,
}: {
  title: string;
  type: 'orientation' | 'preliminary';
  meeting: WorkflowMeeting | null;
  history?: WorkflowMeeting[];
  phaseId: number;
  canSchedule: boolean;
  canManage: boolean;
  busy: boolean;
  run: WorkflowCommand;
  refresh: () => Promise<unknown>;
}) {
  const [mode, setMode] = useState<'schedule' | 'reschedule' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const detail = useQuery({
    queryKey: [...queryKeys.meetings.all, 'detail', meeting?.id],
    queryFn: async () =>
      (await api.get<{ negotiation: MeetingNegotiationView }>(`/meetings/${meeting!.id}`)).data,
    enabled: !!meeting && canManage,
  });
  const confirmed = meeting
    ? isOperationallyConfirmed({
        confirmationStatus:
          meeting.confirmationStatus as MeetingNegotiationView['confirmationStatus'],
      })
    : false;
  return (
    <section className="space-y-3" aria-label={title}>
      <h3 className="text-sm font-semibold text-anac-navy">{title}</h3>
      {meeting ? (
        <>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-anac-muted">Date</dt>
              <dd>{formatWorkflowDate(meeting.scheduledAt)}</dd>
            </div>
            <div>
              <dt className="text-anac-muted">Lieu</dt>
              <dd>{meeting.location || 'À préciser'}</dd>
            </div>
            <div>
              <dt className="text-anac-muted">Statut</dt>
              <dd>{WORKFLOW_MEETING_LABELS[meeting.status] ?? 'État indisponible'}</dd>
            </div>
            <div>
              <dt className="text-anac-muted">Confirmation postulant</dt>
              <dd>{CONFIRMATION_LABELS[meeting.confirmationStatus] ?? 'À confirmer'}</dd>
            </div>
          </dl>
          {detail.data && (
            <MeetingNegotiationCard
              meeting={meeting}
              negotiation={detail.data.negotiation}
              readOnly={!canManage || busy}
              onReschedule={canManage ? () => setMode('reschedule') : undefined}
              setActionError={setError}
              onChanged={refresh}
            />
          )}
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => setMode('reschedule')}
              >
                Replanifier la réunion
              </Button>
              {confirmed && (
                <>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => markMeetingStatus(meeting.id, 'held'),
                        'Réunion marquée tenue.',
                        'meeting'
                      )
                    }
                  >
                    Marquer la réunion tenue
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => markMeetingStatus(meeting.id, 'no_show'),
                        'Absence enregistrée.',
                        'meeting'
                      )
                    }
                  >
                    Constater l’absence
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => markMeetingStatus(meeting.id, 'file_cancelled'),
                        'Réunion annulée.',
                        'meeting'
                      )
                    }
                  >
                    Annuler la réunion
                  </Button>
                </>
              )}
            </div>
          )}
        </>
      ) : (
        <p className="text-sm text-anac-muted">Aucune réunion planifiée.</p>
      )}
      {error && (
        <p role="alert" className="text-sm text-anac-danger">
          {error}
        </p>
      )}
      {canSchedule && (
        <Button size="sm" disabled={busy} onClick={() => setMode('schedule')}>
          {type === 'orientation'
            ? 'Planifier la réunion d’orientation'
            : 'Planifier la réunion préliminaire finale'}
        </Button>
      )}
      {history.length > 0 && (
        <details className="rounded border border-anac-border p-3 text-sm">
          <summary className="cursor-pointer text-anac-muted">
            Tentatives antérieures - historique
          </summary>
          <ul className="mt-2 space-y-2">
            {history.map((row) => (
              <li key={row.id}>
                {formatWorkflowDate(row.scheduledAt)} ·{' '}
                {WORKFLOW_MEETING_LABELS[row.status] ?? 'Historique'}
                {row.location ? ` · ${row.location}` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
      {mode && (
        <MeetingAppointmentForm
          title={mode === 'schedule' ? title : 'Replanifier la réunion'}
          existingMeeting={mode === 'reschedule' ? (meeting ?? undefined) : undefined}
          busy={busy}
          onClose={() => setMode(null)}
          onSubmit={async (values) => {
            const ok = await run(
              async () => {
                if (mode === 'reschedule' && meeting)
                  await rescheduleMeeting(meeting.id, values.scheduledAt);
                else {
                  const result = await scheduleWorkflowMeeting({
                    phaseId,
                    meetingType: type,
                    ...values,
                  });
                  if (result.softOverlapWarning)
                    setError(
                      'Réunion planifiée. Attention : cet agent a déjà une autre réunion ce jour-là.'
                    );
                }
              },
              'Rendez-vous proposé au postulant.',
              'meeting'
            );
            if (ok) setMode(null);
          }}
        />
      )}
    </section>
  );
}
function MeetingAppointmentForm({
  title,
  existingMeeting,
  busy,
  onSubmit,
  onClose,
}: {
  title: string;
  existingMeeting?: WorkflowMeeting;
  busy: boolean;
  onSubmit: (value: { dnAgentId: number; scheduledAt: string; location?: string }) => Promise<void>;
  onClose: () => void;
}) {
  const id = useId(),
    [date, setDate] = useState(''),
    [location, setLocation] = useState(''),
    [agent, setAgent] = useState('');
  const eligible = useQuery({
    queryKey: queryKeys.dossierTeams.eligibleMembers(),
    queryFn: fetchEligibleTeamMembers,
    enabled: !existingMeeting,
  });
  const agentId =
    existingMeeting?.dnAgentId.toString() || agent || (eligible.data?.[0]?.id.toString() ?? '');
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!date || !agentId) return;
    void onSubmit({
      dnAgentId: Number(agentId),
      scheduledAt: new Date(date).toISOString(),
      location: location.trim() || undefined,
    });
  }
  return (
    <Modal
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form={id} disabled={busy || !date || !agentId}>
            Proposer le rendez-vous
          </Button>
        </>
      }
    >
      <form id={id} onSubmit={submit} className="mt-3 space-y-4">
        <label className="block text-sm">
          Date et heure
          <Input
            type="datetime-local"
            required
            value={date}
            disabled={busy}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        {existingMeeting ? (
          <p className="text-sm text-anac-muted">
            Le lieu ({existingMeeting.location || 'à préciser'}) et l’agent affecté sont conservés.
          </p>
        ) : (
          <>
            <label className="block text-sm">
              Lieu
              <Input
                value={location}
                disabled={busy}
                onChange={(e) => setLocation(e.target.value)}
              />
            </label>
            <label className="block text-sm">
              Agent DN chargé de la réunion
              <select
                className="input"
                value={agentId}
                disabled={busy || !eligible.isSuccess}
                onChange={(e) => setAgent(e.target.value)}
              >
                {eligible.data?.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.fullName} ({member.employeeCode})
                  </option>
                ))}
              </select>
            </label>
            {eligible.isError && (
              <p role="alert" className="text-sm text-anac-danger">
                Impossible de charger les membres DN.
              </p>
            )}
          </>
        )}
      </form>
    </Modal>
  );
}
