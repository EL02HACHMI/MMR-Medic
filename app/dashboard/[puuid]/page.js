'use client';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Card, CardContent, CardHeader, CardTitle, CardDescription,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, BarChart, Bar, AreaChart, Area, ReferenceLine,
  RadialBarChart, RadialBar, PolarAngleAxis,
} from 'recharts';
import { ArrowLeft, Brain, ShieldAlert, Target, Stethoscope, Loader2, Sparkles, TrendingDown, Trophy, AlertTriangle, Swords, Activity, Eye, Flag, Skull, Users, Coins, LineChart as LineChartIcon, BookOpen, CheckSquare, Layers, Zap, ChevronRight, Shield, Star } from 'lucide-react';
import { toast } from 'sonner';

function labelColor(color) {
  return {
    green: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
    yellow: 'text-amber-400 border-amber-500/30 bg-amber-500/10',
    red: 'text-rose-400 border-rose-500/30 bg-rose-500/10',
    gray: 'text-slate-400 border-slate-500/30 bg-slate-500/10',
  }[color] || 'text-slate-400';
}

function gaugeColor(score) {
  if (score == null) return '#64748b';
  if (score >= 65) return '#10b981';
  if (score >= 45) return '#f59e0b';
  return '#f43f5e';
}

function impactColor(score) {
  if (score >= 70) return 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10';
  if (score >= 50) return 'text-cyan-300 border-cyan-500/30 bg-cyan-500/10';
  if (score >= 36) return 'text-amber-400 border-amber-500/30 bg-amber-500/10';
  return 'text-rose-400 border-rose-500/30 bg-rose-500/10';
}

export default function Dashboard() {
  const { puuid } = useParams();
  const router = useRouter();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [coaching, setCoaching] = useState(null);
  const [coachLoading, setCoachLoading] = useState(false);
  const [selectedMatchId, setSelectedMatchId] = useState(null);
  const [gameReview, setGameReview] = useState(null);
  const [gameReviewLoading, setGameReviewLoading] = useState(false);
  const [drCoach, setDrCoach] = useState(null);
  const [drCoachLoading, setDrCoachLoading] = useState(false);

  useEffect(() => {
    const cached = sessionStorage.getItem(`mmr:${puuid}`);
    if (cached) {
      try {
        setData(JSON.parse(cached));
        setLoading(false);
        return;
      } catch {
        sessionStorage.removeItem(`mmr:${puuid}`);
      }
    }
    fetch(`/api/profile/${puuid}`)
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(d => { setData(d); setLoading(false); })
      .catch(() => { setLoading(false); toast.error('Profile not found - search again'); router.push('/'); });
  }, [puuid, router]);

  async function getCoaching() {
    setCoachLoading(true);
    try {
      const res = await fetch('/api/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ puuid, profile: data }),
      });
      const d = await res.json();
      if (!res.ok || d.coaching?.error) {
        toast.error(d.message || d.coaching?.message || d.coaching?.error || d.error || 'Coach failed');
      } else {
        setCoaching(d.coaching);
        if (d.coaching?.source === 'local_fallback') {
          toast.info('Using local prescription until EMERGENT_LLM_KEY is configured.');
        }
      }
    } catch (e) {
      toast.error('Coach failed');
    } finally {
      setCoachLoading(false);
    }
  }

  async function getDrCoach() {
    setDrCoachLoading(true);
    try {
      const res = await fetch('/api/ai/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ puuid, profile: data }),
      });
      const d = await res.json();
      if (!res.ok || d.error) {
        toast.error(d.message || d.error || 'DR Coach failed');
      } else {
        setDrCoach(d.report);
      }
    } catch {
      toast.error('DR Coach failed to load');
    } finally {
      setDrCoachLoading(false);
    }
  }

  async function analyzeSelectedGame() {
    if (!selectedMatchId) return;
    setGameReviewLoading(true);
    try {
      const res = await fetch('/api/game-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          puuid,
          matchId: selectedMatchId,
          platform: data.platform || data.region,
          profile: data,
        }),
      });
      const review = await res.json();
      if (!res.ok) {
        toast.error(review.message || review.error || 'Game review failed');
      } else {
        setGameReview(review);
      }
    } catch {
      toast.error('Game review failed');
    } finally {
      setGameReviewLoading(false);
    }
  }

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-cyan-400" /></div>;
  }
  if (!data) return null;
  if (data.insufficientData) {
    return (
      <div className="container mx-auto py-24 text-center">
        <h2 className="text-2xl font-bold">Not enough ranked data</h2>
        <p className="mt-2 text-muted-foreground">{data.message}</p>
        <Button onClick={() => router.push('/')} className="mt-6">Search another player</Button>
      </div>
    );
  }

  const { soloEntry, mmr, matchStats = [], matchImpacts = [], champPool = [] } = data;
  const account = data.account || { gameName: data.gameName, tagLine: data.tagLine };
  const gaugeData = [{ name: 'health', value: mmr?.score ?? 0, fill: gaugeColor(mmr?.score) }];
  const selectedImpact = matchImpacts.find(m => m.matchId === selectedMatchId) || null;

  // Trend chart: reverse to oldest first
  const trend = [...matchStats].reverse().map((m, i) => ({
    game: i + 1,
    kda: +m.kda.toFixed(2),
    csPerMin: +m.csPerMin.toFixed(2),
    win: m.win ? 1 : 0,
  }));

  return (
    <main className="min-h-screen bg-slate-950">
      <div className="container mx-auto px-4 py-8">
        {/* Header */}
        <div className="mb-8 flex items-center justify-between">
          <Button variant="ghost" onClick={() => router.push('/')} className="gap-2">
            <ArrowLeft className="h-4 w-4" /> New search
          </Button>
          <div className="flex items-center gap-2">
            <Stethoscope className="h-5 w-5 text-cyan-400" />
            <span className="font-bold">MMR-Medic</span>
          </div>
        </div>

        {/* Player header */}
        <div className="mb-8">
          <h1 className="text-3xl font-bold md:text-4xl">
            {account.gameName}<span className="text-slate-500">#{account.tagLine}</span>
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {soloEntry ? (
              <Badge variant="outline" className="border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
                {soloEntry.tier} {soloEntry.rank} - {soloEntry.leaguePoints} LP
              </Badge>
            ) : (
              <Badge variant="outline">Unranked Solo/Duo</Badge>
            )}
            {soloEntry && (
              <Badge variant="outline" className="text-slate-300">
                {soloEntry.wins}W / {soloEntry.losses}L ({((soloEntry.wins / (soloEntry.wins + soloEntry.losses)) * 100).toFixed(0)}%)
              </Badge>
            )}
          </div>
        </div>

        {/* Main grid */}
        <div className="grid gap-6 lg:grid-cols-3">
          {/* MMR Gauge */}
          <Card className="border-white/10 bg-slate-900/50 lg:col-span-1">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Target className="h-5 w-5 text-cyan-400" /> MMR Health Gauge
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="relative h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <RadialBarChart innerRadius="70%" outerRadius="100%" data={gaugeData} startAngle={220} endAngle={-40}>
                    <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
                    <RadialBar dataKey="value" cornerRadius={10} background={{ fill: '#1e293b' }} />
                  </RadialBarChart>
                </ResponsiveContainer>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <div className="text-5xl font-bold" style={{ color: gaugeColor(mmr?.score) }}>{mmr?.score ?? '-'}</div>
                  <div className="text-xs text-slate-400">/ 100</div>
                </div>
              </div>
              <div className="mt-4 text-center">
                <Badge variant="outline" className={labelColor(mmr?.color)}>{mmr?.label?.replace(/_/g, ' ')}</Badge>
                <p className="mt-3 text-sm text-slate-300">{mmr?.diagnosis}</p>
              </div>
              {mmr?.signals?.length > 0 && (
                <div className="mt-4 border-t border-white/5 pt-4">
                  <div className="mb-2 text-xs font-semibold uppercase text-slate-500">Red Flags</div>
                  <ul className="space-y-1 text-sm text-slate-400">
                    {mmr.signals.map((s, i) => <li key={i}>- {s}</li>)}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Stats */}
          <Card className="border-white/10 bg-slate-900/50 lg:col-span-2">
            <CardHeader>
              <CardTitle>Performance (last {matchStats.length} games)</CardTitle>
              <CardDescription>KDA and CS/min trend</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
                <Stat label="Winrate" value={`${((mmr?.recentWinrate || 0) * 100).toFixed(0)}%`} />
                <Stat label="Avg KDA" value={mmr?.avgKda?.toFixed(2) ?? '-'} />
                <Stat label="Avg CS/min" value={mmr?.avgCsPerMin?.toFixed(1) ?? '-'} />
                <Stat label="Streak" value={mmr?.streak > 0 ? `W${mmr.streak}` : mmr?.streak < 0 ? `L${Math.abs(mmr.streak)}` : '-'} color={mmr?.streak > 0 ? 'green' : mmr?.streak < 0 ? 'red' : 'gray'} />
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="game" stroke="#64748b" />
                    <YAxis stroke="#64748b" />
                    <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b' }} />
                    <Line type="monotone" dataKey="kda" stroke="#06b6d4" strokeWidth={2} dot={{ r: 3 }} name="KDA" />
                    <Line type="monotone" dataKey="csPerMin" stroke="#a855f7" strokeWidth={2} dot={{ r: 3 }} name="CS/min" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          {/* DR Coach Premium */}
          <DrCoachCard
            report={drCoach}
            loading={drCoachLoading}
            onGenerate={getDrCoach}
            matchCount={matchStats.length}
          />

          {/* Carry / Int Review */}
          <Card className="border-white/10 bg-slate-900/50 lg:col-span-3">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Swords className="h-5 w-5 text-cyan-400" /> Who Carried / Who Inted
              </CardTitle>
              <CardDescription>Impact score per match from KDA, KP, damage share, gold share, CS, vision, objectives, and deaths</CardDescription>
            </CardHeader>
            <CardContent>
              {matchImpacts.length > 0 ? (
                <div className="grid gap-4 xl:grid-cols-2">
                  {matchImpacts.slice(0, 6).map(impact => (
                    <ImpactReview key={impact.matchId} impact={impact} />
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-400">Run a fresh analysis to generate carry/int detection for each match.</p>
              )}
            </CardContent>
          </Card>

          {/* Champion Pool */}
          <Card className="border-white/10 bg-slate-900/50 lg:col-span-1">
            <CardHeader>
              <CardTitle>Champion Pool</CardTitle>
              <CardDescription>Last {matchStats.length} games</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {champPool.slice(0, 6).map(c => (
                <div key={c.champion} className="flex items-center justify-between rounded-md border border-white/5 bg-slate-950/60 px-3 py-2">
                  <div>
                    <div className="font-medium">{c.champion}</div>
                    <div className="text-xs text-slate-500">{c.games}g - KDA {c.avgKda}</div>
                  </div>
                  <Badge variant="outline" className={c.winrate >= 0.55 ? 'text-emerald-400' : c.winrate <= 0.4 ? 'text-rose-400' : 'text-slate-300'}>
                    {(c.winrate * 100).toFixed(0)}%
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Match History */}
          <Card className="border-white/10 bg-slate-900/50 lg:col-span-2">
            <CardHeader>
              <CardTitle>Match History</CardTitle>
              <CardDescription>Red-highlighted rows = games with 7+ deaths (potential leaks)</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Result</TableHead>
                      <TableHead>Champion</TableHead>
                      <TableHead>KDA</TableHead>
                      <TableHead>CS/min</TableHead>
                      <TableHead>Vision</TableHead>
                      <TableHead>Duration</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {matchStats.slice(0, 15).map(m => (
                      <TableRow
                        key={m.matchId}
                        onClick={() => {
                          setSelectedMatchId(m.matchId);
                          setGameReview(null);
                        }}
                        className={`${m.deaths >= 7 ? 'bg-rose-950/30' : ''} ${selectedMatchId === m.matchId ? 'outline outline-1 outline-cyan-500/60' : ''} cursor-pointer hover:bg-white/5`}
                      >
                        <TableCell>
                          <Badge variant="outline" className={m.win ? 'border-emerald-500/30 text-emerald-400' : 'border-rose-500/30 text-rose-400'}>
                            {m.win ? 'WIN' : 'LOSS'}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-medium">{m.champion}</TableCell>
                        <TableCell className={m.deaths >= 7 ? 'text-rose-400' : ''}>
                          {m.kills}/{m.deaths}/{m.assists} <span className="text-slate-500">({m.kda.toFixed(1)})</span>
                        </TableCell>
                        <TableCell>{m.csPerMin.toFixed(1)}</TableCell>
                        <TableCell>{m.visionScore}</TableCell>
                        <TableCell className="text-slate-500">{m.durationMin.toFixed(0)}m</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          {selectedMatchId && (
            <GameReviewPanel
              impact={selectedImpact}
              review={gameReview}
              loading={gameReviewLoading}
              onAnalyze={analyzeSelectedGame}
            />
          )}
        </div>
      </div>
    </main>
  );
}

function Stat({ label, value, color }) {
  const clr = { green: 'text-emerald-400', red: 'text-rose-400', gray: 'text-slate-300' }[color] || 'text-white';
  return (
    <div className="rounded-lg border border-white/5 bg-slate-950/60 p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${clr}`}>{value}</div>
    </div>
  );
}

function PlayerImpactLine({ label, player, icon, compact = false }) {
  if (!player) return null;
  return (
    <div className="min-w-0 rounded-md border border-white/5 bg-slate-950/60 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-xs uppercase text-slate-500">
          {icon}
          <span>{label}</span>
        </div>
        <Badge variant="outline" className={impactColor(player.impactScore)}>
          {player.impactScore}
        </Badge>
      </div>
      <div className="min-w-0">
        <div className="truncate font-medium">{player.name}</div>
        <div className="truncate text-sm text-slate-400">
          {player.champion} - {player.kills}/{player.deaths}/{player.assists}
        </div>
        {!compact && (
          <div className="mt-2 flex flex-wrap gap-1 text-xs text-slate-500">
            <span>KP {Math.round((player.killParticipation || 0) * 100)}%</span>
            <span>DMG {Math.round((player.damageShare || 0) * 100)}%</span>
            <span>CS {player.csPerMin}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function ImpactReview({ impact }) {
  const resultClass = impact.target?.win
    ? 'border-emerald-500/30 text-emerald-400'
    : 'border-rose-500/30 text-rose-400';
  return (
    <div className="rounded-lg border border-white/10 bg-slate-950/50 p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={resultClass}>{impact.target?.win ? 'WIN' : 'LOSS'}</Badge>
            <span className="truncate text-sm text-slate-400">{impact.matchId}</span>
          </div>
          <p className="mt-2 text-sm text-slate-300">{impact.verdict}</p>
        </div>
        <Badge variant="outline" className={impactColor(impact.target?.impactScore || 0)}>
          You: {impact.target?.impactScore ?? '-'}
        </Badge>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <PlayerImpactLine
          label="You"
          player={impact.target}
          icon={<Target className="h-3.5 w-3.5 text-cyan-400" />}
          compact
        />
        <PlayerImpactLine
          label="Carried"
          player={impact.overallCarry}
          icon={<Trophy className="h-3.5 w-3.5 text-emerald-400" />}
          compact
        />
        <PlayerImpactLine
          label="Inted"
          player={impact.overallInter}
          icon={<AlertTriangle className="h-3.5 w-3.5 text-rose-400" />}
          compact
        />
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {impact.teams?.map(team => (
          <div key={team.teamId} className="rounded-md border border-white/5 bg-slate-950/50 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase text-slate-500">{team.side} Team</span>
              <Badge variant="outline" className={team.result === 'WIN' ? 'text-emerald-400' : 'text-rose-400'}>
                {team.result}
              </Badge>
            </div>
            <div className="space-y-2">
              {team.players.slice(0, 5).map(player => (
                <div key={player.puuid} className="flex items-center justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <div className="truncate text-slate-200">{player.champion}</div>
                    <div className="truncate text-xs text-slate-500">{player.name}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">{player.kills}/{player.deaths}/{player.assists}</span>
                    <Badge variant="outline" className={impactColor(player.impactScore)}>
                      {player.impactScore}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function KeyEventRow({ event }) {
  const positive = event.delta >= 0;
  return (
    <div className="grid grid-cols-[3.5rem_1fr_auto] items-center gap-3 border-t border-white/5 px-3 py-2 text-sm first:border-t-0">
      <span className="text-xs text-slate-500">{event.time}</span>
      <div className="min-w-0">
        <span className="font-medium text-slate-200">{event.summary}</span>
        <Badge variant="outline" className={`ml-2 ${positive ? 'border-emerald-500/20 text-emerald-400' : 'border-rose-500/20 text-rose-400'}`}>
          {event.tag}
        </Badge>
      </div>
      <span className={`text-xs font-bold ${positive ? 'text-emerald-400' : 'text-rose-400'}`}>
        {positive ? '+' : ''}{event.delta}
      </span>
    </div>
  );
}

function CoachingSection({ title, items }) {
  if (!items?.length) return null;
  return (
    <div className="rounded-lg border border-white/10 bg-slate-950/50 p-4">
      <h4 className="mb-3 font-semibold text-slate-100">{title}</h4>
      <div className="space-y-3">
        {items.map((item, i) => (
          <div key={i}>
            <div className="text-sm font-medium text-cyan-300">{item.title}</div>
            <p className="mt-1 text-sm leading-relaxed text-slate-300">{item.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function GameReviewPanel({ impact, review, loading, onAnalyze }) {
  const coaching = review?.coaching;
  const reviewImpact = review?.impact || impact;
  const advanced = review?.advancedAnalysis;
  const hasStructuredCoach = Boolean(advanced?.aiCoachSummary?.top3Mistakes?.length);
  return (
    <Card className="border-cyan-500/30 bg-slate-900/60 lg:col-span-3">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Brain className="h-5 w-5 text-cyan-400" /> Game Deep Dive
            </CardTitle>
            <CardDescription>{reviewImpact?.matchId || 'Selected match'} - click AI Coach Review for timeline events and coaching</CardDescription>
          </div>
          <Button onClick={onAnalyze} disabled={loading} className="gap-2 bg-gradient-to-r from-cyan-500 to-blue-600">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {loading ? 'Analyzing...' : review ? 'Re-run AI Coach' : 'AI Coach Review'}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {reviewImpact && (
          <div className="grid gap-3 md:grid-cols-3">
            <PlayerImpactLine
              label="You"
              player={reviewImpact.target}
              icon={<Target className="h-3.5 w-3.5 text-cyan-400" />}
            />
            <PlayerImpactLine
              label="Carried"
              player={reviewImpact.overallCarry}
              icon={<Trophy className="h-3.5 w-3.5 text-emerald-400" />}
            />
            <PlayerImpactLine
              label="Inted"
              player={reviewImpact.overallInter}
              icon={<AlertTriangle className="h-3.5 w-3.5 text-rose-400" />}
            />
          </div>
        )}

        {advanced && <AdvancedAnalysisTabs analysis={advanced} />}

        {review?.keyEvents?.length > 0 && (
          <div className="overflow-hidden rounded-lg border border-cyan-500/20 bg-[#102235]">
            <div className="flex items-center justify-between border-b border-cyan-500/20 px-4 py-3">
              <h4 className="font-semibold text-slate-100">Key Game Events</h4>
              <span className="text-xs text-slate-400">timeline review</span>
            </div>
            <div>
              {review.keyEvents.map((event, i) => <KeyEventRow key={`${event.timestamp}-${i}`} event={event} />)}
            </div>
          </div>
        )}

        {coaching && (
          <div className="space-y-4">
            {hasStructuredCoach ? (
              <AiCoachSummarySection analysis={advanced} />
            ) : (
              <>
                <CoachingSection title="What You Did Well" items={coaching.whatYouDidWell} />
                <CoachingSection title="Areas for Improvement" items={coaching.areasForImprovement} />
              </>
            )}
            <ItemBuildReviewSection review={coaching.itemBuildReview} />
            {!hasStructuredCoach && (
              <>
                <div className="rounded-lg border border-white/10 bg-slate-950/50 p-4">
                  <h4 className="font-semibold text-slate-100">Performance</h4>
                  <p className="mt-2 text-sm leading-relaxed text-slate-300">{coaching.performance?.verdict}</p>
                </div>
                {coaching.keyTakeaways?.length > 0 && (
                  <div className="rounded-lg border border-white/10 bg-slate-950/50 p-4">
                    <h4 className="font-semibold text-slate-100">Key Takeaways for Next Game</h4>
                    <ol className="mt-3 space-y-2 text-sm text-slate-300">
                      {coaching.keyTakeaways.map((takeaway, i) => (
                        <li key={i} className="flex gap-2">
                          <span className="font-bold text-cyan-400">{i + 1}.</span>
                          <span>{takeaway}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {!review && !loading && (
          <p className="text-sm text-slate-400">This selected game is ready. Analyze it to fetch Riot timeline events and generate a mistake-focused coaching review.</p>
        )}
      </CardContent>
    </Card>
  );
}

function scoreTone(score = 0) {
  if (score >= 72) return 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10';
  if (score >= 52) return 'text-cyan-300 border-cyan-500/30 bg-cyan-500/10';
  if (score >= 36) return 'text-amber-400 border-amber-500/30 bg-amber-500/10';
  return 'text-rose-400 border-rose-500/30 bg-rose-500/10';
}

function AnalyticsPanel({ title, icon, children, className = '' }) {
  return (
    <div className={`rounded-lg border border-white/10 bg-slate-950/50 p-4 ${className}`}>
      <div className="mb-3 flex items-center gap-2">
        {icon}
        <h4 className="font-semibold text-slate-100">{title}</h4>
      </div>
      {children}
    </div>
  );
}

function SmallMetric({ label, value, tone = '' }) {
  return (
    <div className="rounded-md border border-white/5 bg-slate-900/60 p-3">
      <div className="text-xs uppercase text-slate-500">{label}</div>
      <div className={`mt-1 text-lg font-bold ${tone}`}>{value}</div>
    </div>
  );
}

function AdvancedAnalysisTabs({ analysis }) {
  return (
    <Tabs defaultValue="overview" className="rounded-lg border border-cyan-500/20 bg-slate-950/30 p-3">
      <TabsList className="flex h-auto flex-wrap justify-start gap-1">
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="review">Review</TabsTrigger>
        <TabsTrigger value="macro">Macro</TabsTrigger>
        <TabsTrigger value="insights">Insights</TabsTrigger>
        <TabsTrigger value="coach">AI Coach</TabsTrigger>
      </TabsList>

      <TabsContent value="overview" className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-3">
          <PerformanceScoreSection analysis={analysis} />
          <WinProbabilitySection analysis={analysis} />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <BiggestSwingsSection analysis={analysis} />
          <TopMistakesSection analysis={analysis} />
        </div>
      </TabsContent>

      <TabsContent value="review" className="grid gap-4 lg:grid-cols-3">
        <DeathReviewSection analysis={analysis} />
        <LanePhaseSection analysis={analysis} />
        <VisionReviewSection analysis={analysis} />
      </TabsContent>

      <TabsContent value="macro" className="grid gap-4 lg:grid-cols-2">
        <ObjectiveReviewSection analysis={analysis} />
        <TeamfightReviewSection analysis={analysis} />
        <GoldEfficiencySection analysis={analysis} />
      </TabsContent>

      <TabsContent value="insights" className="grid gap-4 lg:grid-cols-2">
        <InsightsSection analysis={analysis} />
        <EncounterSegmentsSection analysis={analysis} />
      </TabsContent>

      <TabsContent value="coach">
        <AiCoachSummarySection analysis={analysis} />
      </TabsContent>
    </Tabs>
  );
}

function PerformanceScoreSection({ analysis }) {
  const roleScore = Object.values(analysis.playerPerformanceScores || {})[0];
  const componentData = Object.entries(roleScore?.components || {}).map(([name, score]) => ({ name, score }));
  return (
    <AnalyticsPanel
      title="Performance Score"
      icon={<Activity className="h-4 w-4 text-cyan-400" />}
      className="lg:col-span-1"
    >
      <div className="flex items-end justify-between gap-4">
        <div>
          <Badge variant="outline" className={scoreTone(analysis.performanceScore)}>
            {analysis.performanceScore}/100
          </Badge>
          <p className="mt-2 text-sm text-slate-300">
            {roleScore?.role || analysis.player?.role} profile: {roleScore?.label || 'unknown'}.
          </p>
        </div>
        <div className="text-right text-xs text-slate-500">{analysis.source}</div>
      </div>
      <div className="mt-4 h-44">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={componentData}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
            <XAxis dataKey="name" stroke="#64748b" tick={{ fontSize: 10 }} />
            <YAxis domain={[0, 100]} stroke="#64748b" tick={{ fontSize: 10 }} />
            <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b' }} />
            <Bar dataKey="score" fill="#06b6d4" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-3 space-y-1 text-sm text-slate-300">
        {roleScore?.feedback?.map((item, i) => <p key={i}>{item}</p>)}
      </div>
    </AnalyticsPanel>
  );
}

function WinProbabilitySection({ analysis }) {
  const data = analysis.winProbabilityByMinute || [];
  const latest = data[data.length - 1]?.probability ?? '-';
  return (
    <AnalyticsPanel
      title="Win Probability Graph"
      icon={<LineChartIcon className="h-4 w-4 text-cyan-400" />}
      className="lg:col-span-2"
    >
      <div className="mb-3 flex flex-wrap gap-2">
        <Badge variant="outline" className={scoreTone(Number(latest))}>Final estimate: {latest}%</Badge>
        {analysis.comebackWindows?.length > 0 && <Badge variant="outline" className="text-emerald-400">Comeback window detected</Badge>}
        {analysis.throwWindows?.length > 0 && <Badge variant="outline" className="text-rose-400">Throw window detected</Badge>}
      </div>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
            <XAxis dataKey="minute" stroke="#64748b" tick={{ fontSize: 11 }} />
            <YAxis domain={[0, 100]} stroke="#64748b" tick={{ fontSize: 11 }} />
            <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b' }} />
            <ReferenceLine y={50} stroke="#64748b" strokeDasharray="4 4" />
            <Area type="monotone" dataKey="probability" stroke="#22d3ee" fill="#0891b2" fillOpacity={0.25} strokeWidth={2} name="Win %" />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </AnalyticsPanel>
  );
}

function SwingItem({ swing }) {
  const positive = swing.delta >= 0;
  return (
    <div className="rounded-md border border-white/5 bg-slate-900/60 p-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-slate-200">{swing.startMinute}-{swing.endMinute}m</span>
        <Badge variant="outline" className={positive ? 'text-emerald-400' : 'text-rose-400'}>
          {positive ? '+' : ''}{swing.delta}%
        </Badge>
      </div>
      <p className="mt-1 text-xs text-slate-400">{swing.reason || swing.events?.[0] || swing.classification}</p>
    </div>
  );
}

function BiggestSwingsSection({ analysis }) {
  return (
    <AnalyticsPanel title="Biggest Swings" icon={<TrendingDown className="h-4 w-4 text-amber-400" />}>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase text-emerald-400">Positive</div>
          {(analysis.biggestPositiveSwings || []).slice(0, 3).map((s, i) => <SwingItem key={`p-${i}`} swing={s} />)}
        </div>
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase text-rose-400">Negative</div>
          {(analysis.biggestNegativeSwings || []).slice(0, 3).map((s, i) => <SwingItem key={`n-${i}`} swing={s} />)}
        </div>
      </div>
    </AnalyticsPanel>
  );
}

function TopMistakesSection({ analysis }) {
  return (
    <AnalyticsPanel title="Top Mistakes" icon={<AlertTriangle className="h-4 w-4 text-rose-400" />}>
      <div className="space-y-3">
        {(analysis.topMistakes || []).map((mistake, i) => (
          <div key={mistake.id || i} className="rounded-md border border-white/5 bg-slate-900/60 p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-semibold text-slate-100">{i + 1}. {mistake.title}</span>
              <Badge variant="outline" className={scoreTone(100 - mistake.impactScore)}>{mistake.time}</Badge>
            </div>
            <p className="mt-2 text-sm text-slate-300">{mistake.evidence}</p>
            <p className="mt-1 text-xs text-cyan-300">{mistake.practicalFix}</p>
            {mistake.decisionContext?.simulations?.[0] && (
              <div className="mt-2 flex flex-wrap gap-2 text-xs">
                <Badge variant="outline" className="text-cyan-300">
                  Best action: {mistake.decisionContext.simulations[0].action} {mistake.decisionContext.simulations[0].estimatedWinProbability}%
                </Badge>
                <Badge variant="outline" className="text-amber-300">
                  Taken estimate: {mistake.decisionContext.chosenActionEstimate}%
                </Badge>
              </div>
            )}
          </div>
        ))}
      </div>
    </AnalyticsPanel>
  );
}

function DeathReviewSection({ analysis }) {
  const deaths = analysis.deathReview?.targetDeaths || [];
  return (
    <AnalyticsPanel title="Death Review" icon={<Skull className="h-4 w-4 text-rose-400" />}>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <SmallMetric label="Deaths" value={deaths.length} />
        <SmallMetric label="High impact" value={deaths.filter(d => d.impactScore >= 58).length} tone="text-rose-400" />
      </div>
      <div className="space-y-2">
        {deaths.slice(0, 5).map(death => (
          <div key={death.id} className="rounded-md border border-white/5 bg-slate-900/60 p-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-100">{death.time} - {death.classification}</span>
              <Badge variant="outline" className={scoreTone(100 - death.impactScore)}>{death.impactScore}/100</Badge>
            </div>
            <p className="mt-1 text-slate-400">{death.explanation}</p>
          </div>
        ))}
      </div>
    </AnalyticsPanel>
  );
}

function LanePhaseSection({ analysis }) {
  const lane = analysis.lanePhase || {};
  return (
    <AnalyticsPanel title="Lane Phase" icon={<Swords className="h-4 w-4 text-cyan-400" />}>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <SmallMetric label="Lane score" value={`${lane.laneScore ?? '-'}/100`} tone={scoreTone(lane.laneScore).split(' ')[0]} />
        <SmallMetric label="CS/min 14" value={lane.csPerMin14 ?? '-'} />
        <SmallMetric label="Gold 14" value={lane.goldDiffAt14 > 0 ? `+${lane.goldDiffAt14}` : lane.goldDiffAt14 ?? '-'} />
        <SmallMetric label="XP 14" value={lane.xpDiffAt14 > 0 ? `+${lane.xpDiffAt14}` : lane.xpDiffAt14 ?? '-'} />
      </div>
      <p className="text-sm text-slate-400">Opponent: {lane.laneOpponent?.champion || 'unknown'}</p>
      <div className="mt-3 space-y-1 text-sm text-slate-300">
        {(lane.feedback || []).map((item, i) => <p key={i}>- {item}</p>)}
      </div>
    </AnalyticsPanel>
  );
}

function VisionReviewSection({ analysis }) {
  const vision = analysis.visionReview || {};
  return (
    <AnalyticsPanel title="Vision Review" icon={<Eye className="h-4 w-4 text-emerald-400" />}>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <SmallMetric label="Vision quality" value={`${vision.visionQualityScore ?? '-'}/100`} />
        <SmallMetric label="Objective wards" value={vision.wardsNearUpcomingObjectives ?? 0} />
        <SmallMetric label="Cleared" value={vision.wardsCleared ?? 0} />
        <SmallMetric label="Control wards" value={vision.controlWardPurchases ?? 0} />
      </div>
      <div className="space-y-1 text-sm text-slate-300">
        {(vision.advice || []).map((item, i) => <p key={i}>- {item}</p>)}
      </div>
    </AnalyticsPanel>
  );
}

function ObjectiveReviewSection({ analysis }) {
  const trades = analysis.objectiveReview?.trades || [];
  return (
    <AnalyticsPanel title="Objective Review" icon={<Flag className="h-4 w-4 text-amber-400" />}>
      <p className="mb-3 text-sm text-slate-300">{analysis.objectiveReview?.summary}</p>
      <div className="space-y-2">
        {trades.slice(0, 6).map(trade => (
          <div key={trade.id} className="rounded-md border border-white/5 bg-slate-900/60 p-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium text-slate-100">{trade.time} - {trade.primaryObjective}</span>
              <Badge variant="outline" className={trade.classification === 'positive' ? 'text-emerald-400' : trade.classification === 'negative' ? 'text-rose-400' : 'text-slate-300'}>
                {trade.classification}
              </Badge>
            </div>
            <p className="mt-1 text-slate-400">{trade.explanation}</p>
          </div>
        ))}
      </div>
    </AnalyticsPanel>
  );
}

function TeamfightReviewSection({ analysis }) {
  const fights = analysis.teamfightReview?.fights || [];
  return (
    <AnalyticsPanel title="Teamfight Review" icon={<Users className="h-4 w-4 text-cyan-400" />}>
      <p className="mb-3 text-sm text-slate-300">{analysis.teamfightReview?.summary}</p>
      <div className="space-y-2">
        {fights.slice(0, 5).map(fight => (
          <div key={fight.id} className="rounded-md border border-white/5 bg-slate-900/60 p-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium text-slate-100">{fight.startTime} - {fight.location}</span>
              <Badge variant="outline" className={scoreTone(fight.playerContributionScore)}>{fight.playerContributionScore}/100</Badge>
            </div>
            <p className="mt-1 text-slate-400">{fight.explanation}</p>
          </div>
        ))}
      </div>
    </AnalyticsPanel>
  );
}

function GoldEfficiencySection({ analysis }) {
  const gold = analysis.goldEfficiency || {};
  return (
    <AnalyticsPanel title="Gold Efficiency" icon={<Coins className="h-4 w-4 text-amber-400" />} className="lg:col-span-2">
      <div className="mb-3 grid gap-2 md:grid-cols-4">
        <SmallMetric label="Score" value={`${gold.score ?? '-'}/100`} />
        <SmallMetric label="Dmg/1k gold" value={gold.damagePer1000Gold ?? '-'} />
        <SmallMetric label="KP" value={`${Math.round((gold.killParticipation || 0) * 100)}%`} />
        <SmallMetric label="Objective part." value={`${Math.round((gold.objectiveParticipation || 0) * 100)}%`} />
      </div>
      <p className="text-sm text-slate-300">{gold.verdict}</p>
    </AnalyticsPanel>
  );
}

function InsightsSection({ analysis }) {
  const insights = analysis.insights || {};
  const profile = insights.playerProfile || analysis.playerProfile || {};
  const rating = insights.skillRating || {};
  const patterns = insights.recurringPatterns || analysis.recurringPatterns || [];
  const model = insights.modelMetadata || {};
  return (
    <AnalyticsPanel title="Decision Intelligence" icon={<Brain className="h-4 w-4 text-cyan-400" />}>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <SmallMetric label="Decision accuracy" value={`${insights.decisionAccuracy ?? '-'}/100`} />
        <SmallMetric label="Playstyle" value={insights.playstyle || profile.playstyle || '-'} />
        <SmallMetric label="Skill signal" value={rating.label || '-'} />
        <SmallMetric label="Deviation" value={rating.deviation != null ? `${rating.deviation > 0 ? '+' : ''}${rating.deviation}` : '-'} />
      </div>
      <div className="grid gap-2 md:grid-cols-4">
        <SmallMetric label="Aggression" value={`${profile.aggressionScore ?? '-'}/100`} />
        <SmallMetric label="Greed" value={`${profile.greedScore ?? '-'}/100`} />
        <SmallMetric label="Objective discipline" value={`${profile.objectiveDisciplineScore ?? '-'}/100`} />
        <SmallMetric label="Fight selection" value={`${profile.fightSelectionScore ?? '-'}/100`} />
      </div>
      <div className="mt-4 space-y-2">
        <div className="text-xs font-semibold uppercase text-rose-400">Recurring patterns</div>
        {patterns.slice(0, 3).map(pattern => (
          <div key={pattern.id || pattern.pattern} className="rounded-md border border-white/5 bg-slate-900/60 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-slate-100">{pattern.pattern}</span>
              <Badge variant="outline" className="text-amber-300">impact {pattern.averageImpact}</Badge>
            </div>
            <p className="mt-1 text-slate-300">{pattern.recommendation}</p>
          </div>
        ))}
      </div>
      <div className="mt-4 rounded-md border border-cyan-500/20 bg-cyan-500/10 p-3 text-xs text-cyan-100">
        Model mode: {model.winProbability?.family || 'baseline'} + {model.decisionEngine?.family || 'decision engine'}.
        {model.winProbability?.trainingStatus === 'rule_based_baseline' ? ' Ready for trained ML artifacts when available.' : ''}
      </div>
    </AnalyticsPanel>
  );
}

function EncounterSegmentsSection({ analysis }) {
  const segments = analysis.encounterSegments || analysis.insights?.encounterSegments || [];
  return (
    <AnalyticsPanel title="Event Segmentation" icon={<Activity className="h-4 w-4 text-emerald-400" />}>
      <div className="space-y-2">
        {segments.slice(0, 8).map(segment => (
          <div key={segment.id} className="rounded-md border border-white/5 bg-slate-900/60 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-slate-100">{segment.startTime}-{segment.endTime} - {segment.type}</span>
              <Badge variant="outline" className={segment.outcome === 'won' ? 'text-emerald-400' : segment.outcome === 'lost' ? 'text-rose-400' : 'text-slate-300'}>
                {segment.outcome}
              </Badge>
            </div>
            <p className="mt-1 text-slate-400">{segment.coachingRead}</p>
          </div>
        ))}
      </div>
    </AnalyticsPanel>
  );
}

function CoachMistakeCard({ item, index }) {
  const title = item.biggestMistake || item.mistake;
  const alternative = item.whatToDoInstead || item.whatShouldHaveBeenDone;
  const bestSim = item.actionSimulations?.[0];
  const drivers = item.decisionDrivers || [];
  return (
    <div className="rounded-md border border-white/5 bg-slate-900/60 p-4 text-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-slate-100">Mistake {index + 1}</span>
        <Badge variant="outline" className="border-rose-500/30 text-rose-300">{item.time}</Badge>
      </div>
      <div className="space-y-3">
        <div>
          <div className="text-xs font-semibold uppercase text-rose-400">1. Biggest mistake</div>
          <p className="mt-1 text-slate-100">{title}</p>
          {item.context && <p className="mt-1 text-xs text-slate-500">{item.context}</p>}
        </div>
        <div>
          <div className="text-xs font-semibold uppercase text-amber-400">2. Why it was bad</div>
          <p className="mt-1 text-slate-300">{item.whyItWasBad}</p>
          {item.winProbabilityBefore != null && item.winProbabilityAfter != null && (
            <Badge variant="outline" className="mt-2 border-amber-500/30 text-amber-300">
              Win impact: {item.winProbabilityBefore}% &rarr; {item.winProbabilityAfter}%
            </Badge>
          )}
          {bestSim && (
            <Badge variant="outline" className="ml-2 mt-2 border-cyan-500/30 text-cyan-300">
              Best sim: {bestSim.action} {bestSim.estimatedWinProbability}% ({bestSim.deltaVsPlayerAction > 0 ? '+' : ''}{bestSim.deltaVsPlayerAction})
            </Badge>
          )}
        </div>
        <div>
          <div className="text-xs font-semibold uppercase text-cyan-400">3. What to do instead</div>
          <p className="mt-1 text-cyan-200">{alternative}</p>
        </div>
        <div>
          <div className="text-xs font-semibold uppercase text-emerald-400">4. When to apply it next game</div>
          <p className="mt-1 text-slate-300">{item.whenToApplyNextGame}</p>
        </div>
        {drivers.length > 0 && (
          <div>
            <div className="text-xs font-semibold uppercase text-slate-500">Decision drivers</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {drivers.map(driver => (
                <Badge key={driver.feature} variant="outline" className={driver.direction === 'positive' ? 'text-emerald-400' : driver.direction === 'negative' ? 'text-rose-400' : 'text-slate-300'}>
                  {driver.feature}: {driver.contribution}
                </Badge>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function AiCoachSummarySection({ analysis }) {
  const coach = analysis?.aiCoachSummary || {};
  const mistakes = (coach.top3Mistakes || []).slice(0, 3);
  return (
    <AnalyticsPanel title="AI Coach Review" icon={<Brain className="h-4 w-4 text-cyan-400" />}>
      <p className="text-sm leading-relaxed text-slate-300">{coach.mainDiagnosis}</p>
      <div className="mt-4 grid gap-3 lg:grid-cols-3">
        {mistakes.map((item, i) => <CoachMistakeCard key={`${item.time}-${i}`} item={item} index={i} />)}
      </div>
      {analysis.fallbackNotes?.length > 0 && (
        <div className="mt-4 rounded-md border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-200">
          {analysis.fallbackNotes.join(' ')}
        </div>
      )}
    </AnalyticsPanel>
  );
}

function ItemIcon({ item, size = 28 }) {
  if (!item?.iconUrl) {
    return (
      <div
        className="flex items-center justify-center rounded bg-slate-800 text-[10px] text-slate-400"
        style={{ width: size, height: size }}
      >
        ?
      </div>
    );
  }
  return (
    <img
      src={item.iconUrl}
      alt={item.name || 'item'}
      width={size}
      height={size}
      className="rounded border border-white/10 bg-slate-800 object-cover"
      loading="lazy"
    />
  );
}

function BuildItemChip({ item, highlight = false }) {
  if (!item) return null;
  return (
    <div className={`min-w-0 rounded-md border px-3 py-2 ${highlight ? 'border-cyan-500/40 bg-cyan-500/10' : 'border-white/10 bg-slate-900/60'}`}>
      <div className="flex items-center gap-2">
        <ItemIcon item={item} />
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-slate-100">{item.name}</div>
          {item.minute != null && <div className="text-xs text-slate-500">{item.minute}m</div>}
        </div>
      </div>
    </div>
  );
}

function BuildPath({ title, items = [], tone = 'cyan' }) {
  return (
    <div>
      <div className={`mb-2 text-xs font-semibold uppercase ${tone === 'emerald' ? 'text-emerald-400' : 'text-cyan-400'}`}>{title}</div>
      <div className="grid gap-2 md:grid-cols-3 xl:grid-cols-6">
        {items.length > 0
          ? items.slice(0, 6).map((item, i) => <BuildItemChip key={`${item.itemId}-${i}`} item={item} highlight={tone === 'emerald'} />)
          : <p className="text-sm text-slate-500">No build detected.</p>}
      </div>
    </div>
  );
}

function CompactItemRow({ items = [] }) {
  if (!items.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {items.slice(0, 6).map((item, i) => (
        <div key={`${item.itemId}-${i}`} className="flex items-center gap-2 rounded-md border border-white/10 bg-slate-900/60 px-2 py-1.5">
          <ItemIcon item={item} size={20} />
          <span className="max-w-[120px] truncate text-xs text-slate-300">{item.name}</span>
        </div>
      ))}
    </div>
  );
}

function BuildTimeline({ items = [], optimal = [], dataSource }) {
  const optimalIds = new Set(optimal.map(item => item.itemId));
  const recommendedLabel = dataSource === 'high-elo data' ? 'Recommended from data' : 'Champion baseline';
  return (
    <div>
      <div className="mb-2 text-xs font-semibold uppercase text-slate-500">Item purchase timeline</div>
      <div className="relative">
        <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-10 bg-gradient-to-r from-slate-950/90 to-transparent" />
        <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-10 bg-gradient-to-l from-slate-950/90 to-transparent" />
        <div className="timeline-scrollbar flex snap-x snap-mandatory gap-2 overflow-x-auto pb-3 pr-2">
          {items.slice(0, 12).map((item, i) => {
            const recommended = optimalIds.has(item.itemId);
            return (
              <div key={`${item.itemId}-${item.timestamp || i}`} className={`min-w-[150px] snap-start rounded-md border p-3 transition-colors ${recommended ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-white/10 bg-slate-900/60 hover:bg-slate-900/80'}`}>
                <div className="text-xs text-slate-500">{item.minute != null ? `${item.minute}m` : `#${i + 1}`}</div>
                <div className="mt-1 flex items-center gap-2">
                  <ItemIcon item={item} size={24} />
                  <div className="truncate text-sm font-medium text-slate-100">{String(item.name || '').replace(/\s\(\d+:\d+\)$/, '')}</div>
                </div>
                <Badge variant="outline" className={`mt-2 ${recommended ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {recommended ? recommendedLabel : 'Built path'}
                </Badge>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function RecommendationCard({ rec }) {
  const tone = rec.impact === 'high' ? 'border-rose-500/30 bg-rose-500/10' : rec.impact === 'medium' ? 'border-amber-500/30 bg-amber-500/10' : 'border-cyan-500/30 bg-cyan-500/10';
  return (
    <div className={`rounded-md border p-3 ${tone}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="text-slate-200">{rec.type}</Badge>
        <Badge variant="outline" className={rec.impact === 'high' ? 'text-rose-400' : rec.impact === 'medium' ? 'text-amber-400' : 'text-cyan-300'}>
          {rec.impact} impact
        </Badge>
        {(rec.tags || []).map(tag => (
            <Badge key={tag} variant="outline" className={tag === 'Mistake' ? 'text-rose-400' : tag === 'Situational adjustment' || tag === 'Composition heuristic' ? 'text-amber-400' : 'text-emerald-400'}>
            {tag}
          </Badge>
        ))}
      </div>
      <div className="mt-2 text-sm font-semibold text-slate-100">{rec.message}</div>
      <p className="mt-1 text-sm leading-relaxed text-slate-300">{rec.reasoning}</p>
    </div>
  );
}

function ItemBuildReviewSection({ review }) {
  if (!review) return null;
  const legacy = review.score != null || review.verdict;
  if (legacy) {
    return (
      <div className="rounded-lg border border-white/10 bg-slate-950/50 p-4">
        <h4 className="font-semibold text-slate-100">Item Build Review</h4>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">{review.verdict}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="border-cyan-500/30 text-cyan-300">Build Score: {review.score ?? '-'}/10</Badge>
          <span className="text-xs text-slate-500">{review.buildPath}</span>
        </div>
      </div>
    );
  }

  const comp = review.enemyComp || {};
  return (
    <div className="rounded-lg border border-white/10 bg-slate-950/50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="font-semibold text-slate-100">Item Build Review</h4>
          <p className="mt-1 text-sm text-slate-400">
            {review.matchup?.champion} {review.matchup?.role} vs {review.matchup?.laneOpponent || 'unknown'} - patch {review.matchup?.patch || 'unknown'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline" className={scoreTone(review.buildScore)}>Build Score: {review.buildScore}/100</Badge>
          <Badge variant="outline" className={review.dataSource === 'high-elo data' ? 'text-cyan-300' : 'text-amber-300'}>
            {review.dataSource === 'high-elo data' ? `${review.highElo?.sampleSize || 0} similar high-elo games` : 'Low data confidence - champion baseline logic'}
          </Badge>
          <Badge variant="outline" className="text-slate-300">Confidence {Math.round(((review.confidence ?? review.highElo?.aggregationConfidence) || 0) * 100)}%</Badge>
        </div>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-5">
        <SmallMetric label="Tanks/bruisers" value={`${(comp.tanks || 0) + (comp.bruisers || 0)}`} />
        <SmallMetric label="Squishies" value={comp.squishies ?? 0} />
        <SmallMetric label="CC" value={`${comp.ccLevel ?? 0}/100`} />
        <SmallMetric label="Burst" value={`${comp.burstThreat ?? 0}/100`} />
        <SmallMetric label="Sustain" value={`${comp.healingShielding ?? 0}/100`} />
      </div>

      <div className="mt-5 space-y-5">
        <BuildPath title="Your build" items={review.playerBuild} />
        <BuildPath title="What you should build instead" items={review.optimalBuild} tone="emerald" />
        <BuildTimeline items={review.itemPurchaseTimeline} optimal={review.optimalBuild} dataSource={review.dataSource} />
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <div>
          <div className="mb-2 text-xs font-semibold uppercase text-rose-400">Mistakes detected</div>
          <div className="space-y-2">
            {(review.mistakes || []).length > 0 ? review.mistakes.map((mistake, i) => (
              <div key={i} className="rounded-md border border-rose-500/20 bg-rose-500/10 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="text-rose-400">Mistake</Badge>
                  <Badge variant="outline" className="text-slate-300">{mistake.impact} impact</Badge>
                </div>
                <p className="mt-2 text-sm text-slate-200">{mistake.message}</p>
              </div>
            )) : <p className="text-sm text-slate-400">No major itemization mistake detected.</p>}
          </div>
        </div>
        <div>
          <div className="mb-2 text-xs font-semibold uppercase text-cyan-400">Why this is better</div>
          <div className="space-y-2">
            {(review.recommendations || []).map((rec, i) => <RecommendationCard key={i} rec={rec} />)}
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <div className="rounded-md border border-white/10 bg-slate-900/50 p-3">
          <div className="mb-2 text-xs font-semibold uppercase text-emerald-400">Core items</div>
          <div className="space-y-2">
            {(review.coreItems || []).slice(0, 5).map(item => (
              <div key={item.itemId} className="flex items-center justify-between gap-3 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <ItemIcon item={item} size={22} />
                  <span className="truncate text-slate-200">{item.name}</span>
                </span>
                <span className="text-xs text-slate-500">
                  {review.dataSource === 'high-elo data' && item.games > 0 ? `${Math.round(item.pickRate * 100)}% pick - ${Math.round(item.winRate * 100)}% WR` : 'champion baseline'}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-md border border-white/10 bg-slate-900/50 p-3">
          <div className="mb-2 text-xs font-semibold uppercase text-amber-400">Alternative paths</div>
          <div className="space-y-2">
            {(review.alternativeBuilds || []).slice(0, 3).map(path => (
              <div key={path.name} className="text-sm">
                <div className="font-medium text-slate-100">{path.name}</div>
                <p className="text-slate-400">{path.reasoning}</p>
                <CompactItemRow items={path.items || []} />
              </div>
            ))}
          </div>
        </div>
      </div>

      {(review.invalidSuggestionsRemoved || []).length > 0 && (
        <div className="mt-4 rounded-md border border-rose-500/20 bg-rose-500/10 p-3">
          <div className="mb-2 text-xs font-semibold uppercase text-rose-300">Invalid suggestions removed</div>
          <div className="space-y-2">
            {(review.invalidSuggestionsRemoved || []).slice(0, 6).map((row, idx) => (
              <div key={`${row.item}-${idx}`} className="text-sm">
                <div className="font-medium text-slate-100">{row.item}</div>
                <p className="text-slate-300">{row.reason}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {review.reasoning && (
        <div className="mt-4 rounded-md border border-cyan-500/20 bg-cyan-500/10 p-3">
          <div className="mb-2 text-xs font-semibold uppercase text-cyan-300">Correct item logic</div>
          <p className="text-sm text-slate-200">{review.reasoning.championIdentity}</p>
          <p className="mt-1 text-sm text-slate-300">{review.reasoning.enemyCompRead}</p>
          <p className="mt-1 text-sm text-slate-300">{review.reasoning.matchupLogic}</p>
          <p className="mt-1 text-sm text-slate-200">{review.reasoning.highEloCoachExplanation}</p>
          {review.nextGameRule && <p className="mt-2 text-xs text-cyan-200">Next game rule: {review.nextGameRule}</p>}
        </div>
      )}

      {review.highElo?.notes?.length > 0 && (
        <div className="mt-4 rounded-md border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-200">
          {review.highElo.notes.join(' ')}
        </div>
      )}
    </div>
  );
}

function PrescriptionCard({ icon, title, body, tags = [] }) {
  return (
    <div className="rounded-lg border border-white/10 bg-slate-950/60 p-4">
      <div className="mb-2 flex items-center gap-2">
        {icon}
        <h3 className="font-semibold">{title}</h3>
      </div>
      <p className="text-sm text-slate-300">{body}</p>
      {tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1">
          {tags.map((t, i) => (
            <Badge key={i} variant="outline" className={t.color === 'green' ? 'text-emerald-400' : t.color === 'red' ? 'text-rose-400' : ''}>
              {t.label}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── DR Coach Premium Components ──────────────────────────────────────────────

function gradeColor(grade) {
  return { S: 'text-yellow-300 border-yellow-400/40 bg-yellow-400/10', A: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10', B: 'text-cyan-300 border-cyan-500/30 bg-cyan-500/10', C: 'text-amber-400 border-amber-500/30 bg-amber-500/10', D: 'text-rose-400 border-rose-500/30 bg-rose-500/10' }[grade] || 'text-slate-400';
}

function severityColor(sev) {
  return { high: 'text-rose-400 border-rose-500/30 bg-rose-500/10', medium: 'text-amber-400 border-amber-500/30 bg-amber-500/10', low: 'text-cyan-300 border-cyan-500/30 bg-cyan-500/10' }[sev] || 'text-slate-400';
}

function confidenceBadge(label) {
  return { high: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10', medium: 'text-amber-400 border-amber-500/30 bg-amber-500/10', low: 'text-rose-400 border-rose-500/30 bg-rose-500/10' }[label] || 'text-slate-400';
}

function EvidenceList({ items = [] }) {
  if (!items.length) return null;
  return (
    <ul className="mt-2 space-y-1">
      {items.map((e, i) => (
        <li key={i} className="flex items-start gap-2 text-sm text-slate-300">
          <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-500" />
          <span>{e}</span>
        </li>
      ))}
    </ul>
  );
}

function RuleList({ items = [] }) {
  if (!items.length) return null;
  return (
    <ol className="mt-2 space-y-2">
      {items.map((item, i) => (
        <li key={i} className="rounded-md border border-white/5 bg-slate-900/60 p-3 text-sm">
          <div className="font-medium text-slate-100">{typeof item === 'string' ? item : item.rule}</div>
          {item.reason && <p className="mt-1 text-slate-400">{item.reason}</p>}
          {item.successMetric && (
            <p className="mt-1 text-xs text-cyan-300">✓ Success: {item.successMetric}</p>
          )}
        </li>
      ))}
    </ol>
  );
}

function DiagnosisTab({ report }) {
  const { confidence, playerArchetype, executiveSummary, priorityFocus, strengths = [], weaknesses = [] } = report;
  return (
    <div className="space-y-5">
      {/* Archetype + Confidence Row */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-cyan-500/30 bg-gradient-to-br from-cyan-950/50 to-slate-900/60 p-5">
          <div className="mb-2 flex items-center gap-2">
            <Star className="h-4 w-4 text-cyan-400" />
            <span className="text-xs font-semibold uppercase text-cyan-400">Player Archetype</span>
          </div>
          <div className="text-xl font-bold text-white">{playerArchetype?.name}</div>
          <p className="mt-2 text-sm leading-relaxed text-slate-300">{playerArchetype?.description}</p>
          {playerArchetype?.evidence?.length > 0 && (
            <EvidenceList items={playerArchetype.evidence.slice(0, 3)} />
          )}
        </div>
        <div className="rounded-lg border border-white/10 bg-slate-950/60 p-5">
          <div className="mb-2 flex items-center gap-2">
            <Shield className="h-4 w-4 text-slate-400" />
            <span className="text-xs font-semibold uppercase text-slate-400">Report Confidence</span>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-3xl font-bold text-white">{confidence?.score}</div>
            <Badge variant="outline" className={confidenceBadge(confidence?.label)}>
              {confidence?.label?.toUpperCase()}
            </Badge>
          </div>
          <p className="mt-2 text-sm text-slate-400">{confidence?.reason}</p>
        </div>
      </div>

      {/* Executive Summary */}
      <div className="rounded-lg border border-amber-500/20 bg-amber-950/20 p-5">
        <div className="mb-3 flex items-center gap-2">
          <Zap className="h-4 w-4 text-amber-400" />
          <span className="text-sm font-semibold text-amber-400">Diagnosis</span>
        </div>
        <p className="text-lg font-semibold text-white">{executiveSummary?.oneLineDiagnosis}</p>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {[
            { label: 'Main LP Leak', value: executiveSummary?.mainLPLeak, color: 'text-rose-300' },
            { label: 'Biggest Strength', value: executiveSummary?.biggestStrength, color: 'text-emerald-300' },
            { label: 'Fastest Improvement', value: executiveSummary?.fastestImprovement, color: 'text-cyan-300' },
          ].map(({ label, value, color }) => (
            <div key={label} className="rounded-md border border-white/5 bg-slate-900/60 p-3">
              <div className="text-xs font-semibold uppercase text-slate-500">{label}</div>
              <p className={`mt-1 text-sm font-medium ${color}`}>{value}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Priority Focus */}
      <div className="rounded-lg border border-rose-500/30 bg-rose-950/20 p-5">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-rose-400" />
            <span className="text-sm font-semibold text-rose-400">Primary Focus</span>
          </div>
          <Badge variant="outline" className="border-rose-500/30 text-rose-300">#1 LP Impact</Badge>
        </div>
        <div className="text-lg font-bold text-white">{priorityFocus?.title}</div>
        <p className="mt-2 text-sm text-slate-300">{priorityFocus?.whyItMatters}</p>
        {priorityFocus?.evidence?.length > 0 && (
          <EvidenceList items={priorityFocus.evidence} />
        )}
        {priorityFocus?.howToFix?.length > 0 && (
          <div className="mt-3">
            <div className="mb-2 text-xs font-semibold uppercase text-cyan-400">How to fix</div>
            <RuleList items={priorityFocus.howToFix} />
          </div>
        )}
        {priorityFocus?.successMetric && (
          <div className="mt-3 rounded-md border border-emerald-500/20 bg-emerald-500/10 p-2 text-sm text-emerald-300">
            ✓ Success metric: {priorityFocus.successMetric}
          </div>
        )}
      </div>

      {/* Strengths + Weaknesses */}
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <div className="mb-2 text-xs font-semibold uppercase text-emerald-400">Strengths</div>
          <div className="space-y-2">
            {strengths.slice(0, 3).map((s, i) => (
              <div key={i} className="rounded-md border border-emerald-500/20 bg-emerald-500/5 p-3 text-sm">
                <div className="font-medium text-emerald-300">{s.title}</div>
                <p className="mt-1 text-slate-300">{s.evidence}</p>
                {s.howToExploit && <p className="mt-1 text-xs text-slate-400">Exploit: {s.howToExploit}</p>}
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-2 text-xs font-semibold uppercase text-rose-400">Weaknesses</div>
          <div className="space-y-2">
            {weaknesses.slice(0, 3).map((w, i) => (
              <div key={i} className="rounded-md border border-rose-500/20 bg-rose-500/5 p-3 text-sm">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-rose-300">{w.title}</span>
                  <Badge variant="outline" className={severityColor(w.severity)}>{w.severity}</Badge>
                </div>
                <p className="mt-1 text-slate-300">{w.evidence}</p>
                <p className="mt-1 text-xs text-amber-300">{w.fix}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Coach Verdict */}
      <div className="rounded-lg border border-cyan-500/30 bg-gradient-to-r from-cyan-950/30 to-blue-950/30 p-5">
        <div className="mb-2 flex items-center gap-2">
          <Brain className="h-4 w-4 text-cyan-400" />
          <span className="text-sm font-semibold text-cyan-400">Coach Verdict</span>
        </div>
        <p className="text-sm leading-relaxed text-slate-200">{report.coachVerdict}</p>
      </div>
    </div>
  );
}

function GamePhasesTab({ report }) {
  const { phaseAnalysis } = report;
  const phases = [
    { key: 'earlyGame', label: 'Early Game', icon: <Swords className="h-4 w-4 text-cyan-400" />, data: phaseAnalysis?.earlyGame },
    { key: 'midGame', label: 'Mid Game', icon: <Activity className="h-4 w-4 text-amber-400" />, data: phaseAnalysis?.midGame },
    { key: 'lateGame', label: 'Late Game', icon: <TrendingDown className="h-4 w-4 text-rose-400" />, data: phaseAnalysis?.lateGame },
  ];

  return (
    <div className="space-y-4">
      {phases.map(({ key, label, icon, data }) => (
        <div key={key} className="rounded-lg border border-white/10 bg-slate-950/50 p-5">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            {icon}
            <span className="font-semibold text-slate-100">{label}</span>
            <Badge variant="outline" className={gradeColor(data?.grade)}>Grade: {data?.grade}</Badge>
            {data?.winRate != null && (
              <Badge variant="outline" className={data.winRate >= 50 ? 'text-emerald-400' : 'text-rose-400'}>
                {data.winRate}% WR
              </Badge>
            )}
          </div>
          <p className="text-sm leading-relaxed text-slate-300">{data?.diagnosis}</p>
          {data?.evidence?.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-xs font-semibold uppercase text-slate-500">Evidence</div>
              <EvidenceList items={data.evidence} />
            </div>
          )}
          {data?.action && (
            <div className="mt-3 rounded-md border border-cyan-500/20 bg-cyan-500/10 p-3">
              <div className="mb-1 text-xs font-semibold uppercase text-cyan-400">Action</div>
              <p className="text-sm text-cyan-200">{data.action}</p>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ChampionPoolTab({ report }) {
  const { championPool } = report;
  const sections = [
    {
      label: 'Core Picks', color: 'text-emerald-400', borderColor: 'border-emerald-500/20 bg-emerald-500/5',
      items: championPool?.corePicks ?? [],
      render: (c, i) => (
        <div key={i} className="rounded-md border border-emerald-500/20 bg-emerald-500/5 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-emerald-300">{c.champion}</span>
            <Badge variant="outline" className="border-cyan-500/30 text-cyan-300">{c.role}</Badge>
          </div>
          <p className="mt-1 text-slate-300">{c.reason}</p>
          {c.specificRule && <p className="mt-1 text-xs text-cyan-200">Rule: {c.specificRule}</p>}
        </div>
      ),
    },
    {
      label: 'Test Picks', color: 'text-amber-400', borderColor: 'border-amber-500/20 bg-amber-500/5',
      items: championPool?.testPicks ?? [],
      render: (c, i) => (
        <div key={i} className="rounded-md border border-amber-500/20 bg-amber-500/5 p-3 text-sm">
          <span className="font-semibold text-amber-300">{c.champion}</span>
          <p className="mt-1 text-slate-300">{c.reason}</p>
          {c.conditionToKeep && <p className="mt-1 text-xs text-amber-200">Keep if: {c.conditionToKeep}</p>}
        </div>
      ),
    },
    {
      label: 'Drop for Now', color: 'text-rose-400', borderColor: 'border-rose-500/20 bg-rose-500/5',
      items: championPool?.dropForNow ?? [],
      render: (c, i) => (
        <div key={i} className="rounded-md border border-rose-500/20 bg-rose-500/5 p-3 text-sm">
          <span className="font-semibold text-rose-300">{c.champion}</span>
          <p className="mt-1 text-slate-300">{c.reason}</p>
          {c.whenToReintroduce && <p className="mt-1 text-xs text-slate-400">Reintroduce when: {c.whenToReintroduce}</p>}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="rounded-md border border-cyan-500/20 bg-cyan-500/10 p-3 text-sm text-cyan-200">
        Recommended pool size: <strong>{championPool?.recommendedPoolSize ?? 2}</strong> champions for ranked focus
      </div>
      {sections.map(({ label, color, items, render }) => items.length > 0 && (
        <div key={label}>
          <div className={`mb-2 text-xs font-semibold uppercase ${color}`}>{label}</div>
          <div className="space-y-2">{items.map(render)}</div>
        </div>
      ))}
    </div>
  );
}

function TrainingPlanTab({ report }) {
  const { trainingPlan, doNotFocusOnYet } = report;

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-3 flex items-center gap-2">
          <CheckSquare className="h-4 w-4 text-cyan-400" />
          <span className="font-semibold text-slate-100">Next 10 Games — Rules</span>
        </div>
        <RuleList items={trainingPlan?.next10Games ?? []} />
      </div>

      {trainingPlan?.next30Days?.length > 0 && (
        <div>
          <div className="mb-3 flex items-center gap-2">
            <Layers className="h-4 w-4 text-amber-400" />
            <span className="font-semibold text-slate-100">30-Day Routine</span>
          </div>
          <div className="space-y-3">
            {trainingPlan.next30Days.map((item, i) => (
              <div key={i} className="rounded-md border border-white/5 bg-slate-900/60 p-4 text-sm">
                <div className="font-semibold text-amber-300">{item.focus}</div>
                <p className="mt-1 text-slate-300">{item.routine}</p>
                {item.target && <p className="mt-1 text-xs text-emerald-300">Target: {item.target}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {doNotFocusOnYet && (
        <div className="rounded-md border border-slate-500/20 bg-slate-800/40 p-4 text-sm">
          <div className="mb-1 text-xs font-semibold uppercase text-slate-500">Do Not Focus On Yet</div>
          <div className="font-medium text-slate-300">{doNotFocusOnYet.topic}</div>
          <p className="mt-1 text-slate-500">{doNotFocusOnYet.reason}</p>
        </div>
      )}
    </div>
  );
}

function MatchReviewTab({ report }) {
  const { matchReviewChecklist = [], roleAnalysis } = report;

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-3 flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-cyan-400" />
          <span className="font-semibold text-slate-100">Replay Review Checklist</span>
        </div>
        <div className="space-y-2">
          {matchReviewChecklist.map((item, i) => (
            <div key={i} className="flex items-start gap-3 rounded-md border border-white/5 bg-slate-900/60 p-3 text-sm">
              <div className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border border-cyan-500/40 text-[10px] text-cyan-400 font-bold">
                {i + 1}
              </div>
              <span className="text-slate-300">{item}</span>
            </div>
          ))}
        </div>
      </div>

      {roleAnalysis && (
        <div className="rounded-lg border border-white/10 bg-slate-950/50 p-4">
          <div className="mb-3 text-xs font-semibold uppercase text-slate-400">Role Analysis</div>
          <p className="mb-3 text-sm text-slate-300">{roleAnalysis.reasoning}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/5 text-xs uppercase text-slate-500">
                  <th className="pb-2 text-left">Role</th>
                  <th className="pb-2 text-right">Games</th>
                  <th className="pb-2 text-right">WR%</th>
                  <th className="pb-2 text-right">KDA</th>
                  <th className="pb-2 text-right">Deaths</th>
                  <th className="pb-2 text-left pl-3">Verdict</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {(roleAnalysis.roleTable ?? []).map((row, i) => (
                  <tr key={i} className="text-slate-300">
                    <td className="py-2 font-medium">{row.role}</td>
                    <td className="py-2 text-right">{row.games}</td>
                    <td className={`py-2 text-right ${row.winRate >= 55 ? 'text-emerald-400' : row.winRate <= 40 ? 'text-rose-400' : ''}`}>
                      {row.winRate != null ? `${row.winRate}%` : '—'}
                    </td>
                    <td className="py-2 text-right">{row.avgKDA ?? '—'}</td>
                    <td className="py-2 text-right">{row.avgDeaths ?? '—'}</td>
                    <td className="py-2 pl-3 text-xs text-slate-400">{row.verdict}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function DrCoachCard({ report, loading, onGenerate, matchCount }) {
  return (
    <Card className="border-indigo-500/30 bg-gradient-to-br from-indigo-950/40 via-slate-900/60 to-slate-900/50 lg:col-span-3">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Brain className="h-5 w-5 text-indigo-400" />
              DR Coach
              <Badge variant="outline" className="border-indigo-500/30 text-indigo-300 text-xs">Premium</Badge>
            </CardTitle>
            <CardDescription>
              Advanced coaching engine — diagnoses patterns across {matchCount} recent ranked games using Claude AI
            </CardDescription>
          </div>
          {!report && (
            <Button
              onClick={onGenerate}
              disabled={loading}
              className="gap-2 bg-gradient-to-r from-indigo-500 to-blue-600 hover:from-indigo-400 hover:to-blue-500"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {loading ? 'Analyzing...' : 'Generate DR Coach Report'}
            </Button>
          )}
          {report && (
            <Button
              onClick={onGenerate}
              disabled={loading}
              variant="outline"
              className="gap-2 border-indigo-500/30 text-indigo-300 hover:bg-indigo-500/10"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {loading ? 'Re-analyzing...' : 'Regenerate Report'}
            </Button>
          )}
        </div>
      </CardHeader>

      {!report && !loading && (
        <CardContent>
          <div className="rounded-lg border border-indigo-500/20 bg-indigo-500/5 p-6 text-center">
            <Brain className="mx-auto mb-3 h-10 w-10 text-indigo-400 opacity-60" />
            <p className="text-sm text-slate-400">
              DR Coach analyzes your role patterns, champion pool, death profile, consistency, and game phase performance — then gives you a specific, evidence-based training plan.
            </p>
          </div>
        </CardContent>
      )}

      {loading && (
        <CardContent>
          <div className="flex flex-col items-center gap-3 py-10">
            <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
            <p className="text-sm text-slate-400">Analyzing {matchCount} games and building your coaching report...</p>
          </div>
        </CardContent>
      )}

      {report && !loading && (
        <CardContent>
          <Tabs defaultValue="diagnosis" className="w-full">
            <TabsList className="flex h-auto flex-wrap justify-start gap-1 bg-slate-900/60">
              <TabsTrigger value="diagnosis" className="gap-1.5 text-xs"><Zap className="h-3.5 w-3.5" />Diagnosis</TabsTrigger>
              <TabsTrigger value="phases" className="gap-1.5 text-xs"><Activity className="h-3.5 w-3.5" />Game Phases</TabsTrigger>
              <TabsTrigger value="champions" className="gap-1.5 text-xs"><Swords className="h-3.5 w-3.5" />Champion Pool</TabsTrigger>
              <TabsTrigger value="training" className="gap-1.5 text-xs"><CheckSquare className="h-3.5 w-3.5" />Training Plan</TabsTrigger>
              <TabsTrigger value="review" className="gap-1.5 text-xs"><BookOpen className="h-3.5 w-3.5" />Match Review</TabsTrigger>
            </TabsList>
            <TabsContent value="diagnosis" className="mt-4"><DiagnosisTab report={report} /></TabsContent>
            <TabsContent value="phases" className="mt-4"><GamePhasesTab report={report} /></TabsContent>
            <TabsContent value="champions" className="mt-4"><ChampionPoolTab report={report} /></TabsContent>
            <TabsContent value="training" className="mt-4"><TrainingPlanTab report={report} /></TabsContent>
            <TabsContent value="review" className="mt-4"><MatchReviewTab report={report} /></TabsContent>
          </Tabs>
        </CardContent>
      )}
    </Card>
  );
}
