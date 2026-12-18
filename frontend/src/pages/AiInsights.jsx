import React, { useState, useEffect, useCallback } from 'react';
import { useNotification } from '../context/NotificationContext';
import { Sparkles, RefreshCw, ThumbsUp, ThumbsDown, TrendingUp, AlertCircle, ChevronDown, ChevronRight, CheckCircle2, Ban } from 'lucide-react';
import { adaptiveAiService } from '../services/api';
import Button from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { LoadingState } from '../components/ui/LoadingState';
import EmptyState from '../components/ui/EmptyState';

const TYPE_META = {
  review_price: { label: 'Price Review', icon: TrendingUp },
  improve_listing_quality: { label: 'Listing Quality', icon: AlertCircle },
};

const STATUS_BADGE = {
  proposed: { variant: 'info', label: 'New' },
  accepted: { variant: 'success', label: 'Accepted' },
  rejected: { variant: 'neutral', label: 'Rejected' },
  dismissed: { variant: 'neutral', label: 'Dismissed' },
  executed: { variant: 'success', label: 'Executed' },
  expired: { variant: 'neutral', label: 'Expired' },
};

const RULE_STATUS_BADGE = {
  pending_approval: { variant: 'info', label: 'Pending' },
  approved: { variant: 'success', label: 'Approved' },
  edited: { variant: 'info', label: 'Edited' },
  rejected: { variant: 'neutral', label: 'Rejected' },
  disabled: { variant: 'neutral', label: 'Disabled' },
  superseded: { variant: 'neutral', label: 'Superseded' },
};

function confidenceBadge(confidence) {
  const pct = Math.round((confidence || 0) * 100);
  if (pct >= 85) return { variant: 'success', label: `${pct}% confidence` };
  if (pct >= 60) return { variant: 'warning', label: `${pct}% confidence` };
  return { variant: 'neutral', label: `${pct}% confidence` };
}

const TABS = [
  { key: 'recommendations', label: 'Recommendations' },
  { key: 'groups', label: 'Product Groups' },
  { key: 'rules', label: 'Discovered Rules' },
];

export default function AiInsights() {
  const { toast } = useNotification();
  const [tab, setTab] = useState('recommendations');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [preferences, setPreferences] = useState([]);
  const [recommendations, setRecommendations] = useState([]);
  const [actingOn, setActingOn] = useState(null);

  const [status, setStatus] = useState(null);
  const [groups, setGroups] = useState([]);
  const [expandedGroup, setExpandedGroup] = useState(null);
  const [groupProfiles, setGroupProfiles] = useState({});

  const [rules, setRules] = useState([]);
  const [rulesLoaded, setRulesLoaded] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [profileRes, recsRes, statusRes] = await Promise.all([
        adaptiveAiService.getLearningProfile(),
        adaptiveAiService.getRecommendations('proposed'),
        adaptiveAiService.getAnalysisStatus(),
      ]);
      setPreferences(profileRes.data?.preferences || []);
      setRecommendations(recsRes.data?.recommendations || []);
      setStatus(statusRes.data || null);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load AI insights.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  const loadGroups = useCallback(async () => {
    try {
      const res = await adaptiveAiService.getProductGroups();
      setGroups(res.data?.groups || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load product groups.');
    }
  }, []);

  const loadRules = useCallback(async () => {
    try {
      const res = await adaptiveAiService.getDiscoveredRules();
      setRules(res.data?.rules || []);
      setRulesLoaded(true);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load discovered rules.');
    }
  }, []);

  useEffect(() => {
    if (tab === 'groups' && groups.length === 0) loadGroups();
    if (tab === 'rules' && !rulesLoaded) loadRules();
  }, [tab, groups.length, rulesLoaded, loadGroups, loadRules]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await adaptiveAiService.refresh();
      toast.success(`Generated ${res.data?.created ?? 0} new recommendation(s).`);
      await loadAll();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to refresh recommendations.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleAnalyze = async () => {
    setAnalyzing(true);
    try {
      const res = await adaptiveAiService.analyze();
      toast.success(`Analyzed account - ${res.data?.classification?.classified ?? 0} listing(s) classified, ${res.data?.rules?.candidatesWritten ?? 0} rule(s) found.`);
      await loadAll();
      setGroups([]);
      setRulesLoaded(false);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to analyze account.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFeedback = async (id, action) => {
    setActingOn(id);
    try {
      await adaptiveAiService.submitFeedback(id, action);
      toast.success(action === 'accept' ? 'Marked as accepted.' : 'Dismissed.');
      setRecommendations(prev => prev.filter(r => r._id !== id));
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to record feedback.');
    } finally {
      setActingOn(null);
    }
  };

  const toggleGroup = async (groupName) => {
    if (expandedGroup === groupName) { setExpandedGroup(null); return; }
    setExpandedGroup(groupName);
    if (!groupProfiles[groupName]) {
      try {
        const res = await adaptiveAiService.getGroupProfile(groupName);
        setGroupProfiles(prev => ({ ...prev, [groupName]: res.data?.profiles || [] }));
      } catch (err) {
        toast.error('Failed to load group profile.');
      }
    }
  };

  const handleRuleAction = async (ruleId, action) => {
    setActingOn(ruleId);
    try {
      if (action === 'approve') await adaptiveAiService.approveRule(ruleId);
      else if (action === 'reject') await adaptiveAiService.rejectRule(ruleId);
      else if (action === 'disable') await adaptiveAiService.disableRule(ruleId);
      toast.success(`Rule ${action}d.`);
      await loadRules();
    } catch (err) {
      toast.error(err.response?.data?.message || `Failed to ${action} rule.`);
    } finally {
      setActingOn(null);
    }
  };

  if (loading) return <LoadingState label="Loading AI Insights..." />;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <p className="text-xs font-semibold text-slate-500 max-w-2xl">
          Adaptive AI learns your selling patterns from your own listing activity: product
          groups, title/description patterns, pricing, shipping and package habits. Nothing
          here is auto-applied - every suggestion needs your review.
        </p>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" icon={<Sparkles size={14} />} onClick={handleAnalyze} loading={analyzing}>
            Analyze My Account
          </Button>
        </div>
      </div>

      {status && (
        <div className="bg-white rounded-2xl border border-border p-4 grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div><p className="text-lg font-black text-slate-900">{status.totalListings}</p><p className="text-[10px] font-bold text-slate-400 uppercase">Total Listings</p></div>
          <div><p className="text-lg font-black text-slate-900">{status.classifiedListings}</p><p className="text-[10px] font-bold text-slate-400 uppercase">Classified</p></div>
          <div><p className="text-lg font-black text-slate-900">{status.productGroupsFound}</p><p className="text-[10px] font-bold text-slate-400 uppercase">Product Groups</p></div>
          <div><p className="text-lg font-black text-slate-900">{status.rulesPendingApproval}</p><p className="text-[10px] font-bold text-slate-400 uppercase">Rules Pending</p></div>
        </div>
      )}

      <div className="flex items-center gap-1 border-b border-border">
        {TABS.map(t => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-colors ${
              tab === t.key ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'recommendations' && (
        <>
          <div className="bg-white rounded-2xl border border-border p-5">
            <h3 className="text-xs font-black text-slate-700 uppercase tracking-wide mb-3">Your Learning Profile</h3>
            {preferences.length === 0 ? (
              <EmptyState
                icon={<Sparkles size={20} />}
                title="Not enough activity yet"
                description="List and manage a few more items and Adaptive AI will start learning your preferences."
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {preferences.map(p => (
                  <div key={p._id || p.key} className="rounded-xl border border-border p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-black text-slate-700 capitalize">{p.key.replace(/_/g, ' ')}</span>
                      <Badge variant={p.source === 'explicit' ? 'brand' : 'neutral'}>{p.source}</Badge>
                    </div>
                    <p className="text-sm font-bold text-slate-900 mt-1.5">
                      {JSON.stringify(p.explicitValue ?? p.inferredValue ?? '—')}
                    </p>
                    {p.source !== 'explicit' && (
                      <p className="text-[10px] font-semibold text-slate-400 mt-1">
                        {Math.round((p.confidence || 0) * 100)}% confidence · {p.evidenceCount} events
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-border p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-black text-slate-700 uppercase tracking-wide">Recommendations</h3>
              <Button variant="secondary" size="sm" icon={<RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />} onClick={handleRefresh} loading={refreshing}>
                Refresh
              </Button>
            </div>
            {recommendations.length === 0 ? (
              <EmptyState
                icon={<Sparkles size={20} />}
                title="No open recommendations"
                description="Click Refresh to check for new price-review or listing-quality suggestions."
              />
            ) : (
              <div className="space-y-3">
                {recommendations.map(rec => {
                  const meta = TYPE_META[rec.type] || { label: rec.type, icon: Sparkles };
                  const Icon = meta.icon;
                  return (
                    <div key={rec._id} className="rounded-xl border border-border p-4 flex items-start justify-between gap-4">
                      <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                          <Icon size={16} />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-slate-800">{meta.label}</span>
                            <Badge variant={(STATUS_BADGE[rec.status] || {}).variant || 'neutral'}>
                              {(STATUS_BADGE[rec.status] || {}).label || rec.status}
                            </Badge>
                            {rec.confidence != null && (
                              <span className="text-[10px] font-semibold text-slate-400">{Math.round(rec.confidence * 100)}% confidence</span>
                            )}
                          </div>
                          {rec.entityId?.title && (
                            <p className="text-[11px] font-bold text-slate-700 mt-1">{rec.entityId.title}</p>
                          )}
                          <p className="text-[11px] font-semibold text-slate-500 mt-0.5 max-w-xl">{rec.rationale}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button size="sm" variant="secondary" icon={<ThumbsUp size={13} />} disabled={actingOn === rec._id} onClick={() => handleFeedback(rec._id, 'accept')}>
                          Accept
                        </Button>
                        <Button size="sm" variant="ghost" icon={<ThumbsDown size={13} />} disabled={actingOn === rec._id} onClick={() => handleFeedback(rec._id, 'dismiss')}>
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'groups' && (
        <div className="bg-white rounded-2xl border border-border p-5">
          <h3 className="text-xs font-black text-slate-700 uppercase tracking-wide mb-3">Product Groups</h3>
          {groups.length === 0 ? (
            <EmptyState icon={<Sparkles size={20} />} title="No groups yet" description="Click Analyze My Account to classify your listings into product groups." />
          ) : (
            <div className="space-y-2">
              {groups.map(g => {
                const isOpen = expandedGroup === g.group;
                const profiles = groupProfiles[g.group] || [];
                return (
                  <div key={g.group} className="rounded-xl border border-border overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleGroup(g.group)}
                      className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50"
                    >
                      <div className="flex items-center gap-2">
                        {isOpen ? <ChevronDown size={14} className="text-slate-400" /> : <ChevronRight size={14} className="text-slate-400" />}
                        <span className="text-xs font-bold text-slate-700">{g.group}</span>
                        <span className="text-[10px] font-semibold text-slate-400">{g.department}</span>
                      </div>
                      <Badge variant={g.listingCount > 0 ? 'brand' : 'neutral'}>{g.listingCount} listing{g.listingCount === 1 ? '' : 's'}</Badge>
                    </button>
                    {isOpen && (
                      <div className="px-4 pb-4 border-t border-border bg-slate-50/50 pt-3">
                        {profiles.length === 0 ? (
                          <p className="text-[11px] font-semibold text-slate-400 py-3">No learned profile yet for this group (needs at least 5 classified listings).</p>
                        ) : profiles.map((p, i) => (
                          <div key={i} className="space-y-2 text-[11px] font-semibold text-slate-600">
                            <p><span className="text-slate-400">Title order:</span> {p.titlePattern?.fieldOrder?.length ? p.titlePattern.fieldOrder.join(' → ') : 'Not enough evidence'}</p>
                            <p><span className="text-slate-400">Avg description length:</span> {p.descriptionPattern?.avgLength || '—'} chars</p>
                            <p><span className="text-slate-400">Median price:</span> {p.pricing?.median != null ? `$${p.pricing.median}` : '—'} {p.pricing?.topEnding ? `(common ending ${p.pricing.topEnding})` : ''}</p>
                            <p><span className="text-slate-400">Free shipping:</span> {p.shipping?.freeRatio != null ? `${Math.round(p.shipping.freeRatio * 100)}%` : 'No data'}</p>
                            <p><span className="text-slate-400">Median package weight:</span> {p.package?.medianWeightOz != null ? `${p.package.medianWeightOz} oz` : 'No data'}</p>
                            <p><span className="text-slate-400">Evidence:</span> {p.evidenceCount} listing(s)</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'rules' && (
        <div className="bg-white rounded-2xl border border-border p-5">
          <h3 className="text-xs font-black text-slate-700 uppercase tracking-wide mb-3">Discovered Rules</h3>
          {rules.length === 0 ? (
            <EmptyState icon={<Sparkles size={20} />} title="No rules discovered yet" description="Rules appear once a product group has enough consistent evidence (title order, pricing, shipping, package or listing-time patterns)." />
          ) : (
            <div className="space-y-2">
              {rules.map(rule => {
                const statusMeta = RULE_STATUS_BADGE[rule.status] || { variant: 'neutral', label: rule.status };
                const confMeta = confidenceBadge(rule.confidence);
                return (
                  <div key={rule._id} className="rounded-xl border border-border p-4">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-700">{rule.name}</span>
                          <Badge variant="neutral" className="normal-case">{rule.productGroup}</Badge>
                          <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                          <Badge variant={confMeta.variant}>{confMeta.label}</Badge>
                        </div>
                        <p className="text-[10px] font-semibold text-slate-400 mt-1">
                          Evidence: {rule.evidence?.matchedCount}/{rule.evidence?.sampleCount} listings ({Math.round((rule.evidence?.matchRate || 0) * 100)}% match rate)
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {rule.status === 'pending_approval' || rule.status === 'edited' ? (
                          <>
                            <Button size="sm" icon={<CheckCircle2 size={13} />} loading={actingOn === rule._id} onClick={() => handleRuleAction(rule._id, 'approve')}>
                              Approve
                            </Button>
                            <Button size="sm" variant="ghost" icon={<Ban size={13} />} loading={actingOn === rule._id} onClick={() => handleRuleAction(rule._id, 'reject')}>
                              Reject
                            </Button>
                          </>
                        ) : rule.status === 'approved' ? (
                          <Button size="sm" variant="ghost" icon={<Ban size={13} />} loading={actingOn === rule._id} onClick={() => handleRuleAction(rule._id, 'disable')}>
                            Disable
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
