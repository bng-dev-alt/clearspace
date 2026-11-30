'use client';

import React from 'react';
import { useSavedAi } from '../../hooks/useSavedAi';
import SavedAiStatus from '../ai/SavedAiStatus';
import { Sun, CheckCircle, Target, AlertCircle, Sparkles } from 'lucide-react';
import { Column } from '../../types/kanban';
import { Button } from '../ui';

export interface DailyBriefData {
  greeting: string;
  executiveSummary: string;
  completedYesterday: string[];
  topPrioritiesToday: string[];
  capacityAlerts: string[];
  recommendedActions: string[];
}

interface ExecutiveSummaryCardProps {
  /** FP-06.04: inside a dashboard widget frame (no own card, no own title) */
  bare?: boolean;
  columns: Column[];
  projectName: string;
}

/**
 * The same saved daily brief as AiDailyBriefModal (FP-06.07: one saved result per person and project, shared by both views). It is
 * never generated automatically on the dashboard: the saved brief is shown, "Vygenerovat" / "Aktualizovat brief" generate on request.
 */
export default function ExecutiveSummaryCard({ columns: _columns, projectName: _projectName, bare = false }: ExecutiveSummaryCardProps) {
  const ai = useSavedAi<DailyBriefData>({
    feature: 'daily_brief', endpoint: '/api/ai/daily-brief', label: 'AI Daily Brief', projectId: null, body: {}, enabled: true,
  });
  const brief = ai.result;
  const isLoading = ai.generating && !brief;
  const error = brief ? null : ai.error;
  const fetchBrief = ai.generate;

  return (
    <div className={bare ? 'dash-bare' : 'cs-card'} style={bare ? { display: 'flex', flexDirection: 'column', gap: '0.85rem' } : { padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }} data-testid="executive-summary-card">
      {!bare && (
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
          <Sparkles size={16} style={{ color: 'var(--accent)' }} />
          <span style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--text)' }}>Daily Brief</span>
        </div>
      </div>
      )}
      {brief && (
        <SavedAiStatus meta={ai.meta} generating={ai.generating} error={ai.error} onRegenerate={fetchBrief}
          actionLabel="Aktualizovat brief" dateSensitive testId="executive-summary-status" />
      )}

      {!brief && !isLoading && !error && ai.phase !== 'checking' && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.6rem', padding: '1rem 0' }}>
          <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
            Zatím nemáte uložený denní přehled. AI ho na požádání shrne do pár vět: priority, kapacita, doporučené kroky.
          </span>
          <Button type="button" variant="primary" size="sm" onClick={fetchBrief} data-testid="generate-executive-summary-btn">
            <Sparkles size={13} />
            Vygenerovat shrnutí
          </Button>
        </div>
      )}

      {isLoading && (
        <div style={{ padding: '1rem 0', textAlign: 'center', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
          Generuji shrnutí...
        </div>
      )}

      {error && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <span style={{ fontSize: '0.78rem', color: 'var(--danger)' }}>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={fetchBrief} data-testid="retry-executive-summary-btn">
            Zkusit znovu
          </Button>
        </div>
      )}

      {brief && !isLoading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
            <Sun size={15} style={{ color: 'var(--warning)', flexShrink: 0, marginTop: '0.1rem' }} />
            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text)', lineHeight: 1.5 }}>{brief.executiveSummary}</p>
          </div>

          {brief.topPrioritiesToday.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.35rem' }}>
                <Target size={13} style={{ color: 'var(--accent)' }} />
                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text)' }}>Priority</span>
              </div>
              <ul style={{ margin: 0, paddingLeft: '1.2rem', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                {brief.topPrioritiesToday.map((item, i) => (
                  <li key={i} style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {brief.capacityAlerts.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.35rem' }}>
                <AlertCircle size={13} style={{ color: 'var(--danger)' }} />
                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text)' }}>Upozornění na kapacitu</span>
              </div>
              <ul style={{ margin: 0, paddingLeft: '1.2rem', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                {brief.capacityAlerts.map((item, i) => (
                  <li key={i} style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {brief.recommendedActions.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.35rem' }}>
                <CheckCircle size={13} style={{ color: 'var(--success)' }} />
                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text)' }}>Doporučené kroky</span>
              </div>
              <ul style={{ margin: 0, paddingLeft: '1.2rem', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                {brief.recommendedActions.map((item, i) => (
                  <li key={i} style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{item}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
