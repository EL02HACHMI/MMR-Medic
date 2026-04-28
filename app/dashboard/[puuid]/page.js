'use client';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Card, CardContent, CardHeader, CardTitle, CardDescription,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid,
  RadialBarChart, RadialBar, PolarAngleAxis,
} from 'recharts';
import { ArrowLeft, Brain, ShieldAlert, Target, Stethoscope, Loader2, Sparkles, TrendingUp, TrendingDown, Skull } from 'lucide-react';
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

export default function Dashboard() {
  const { puuid } = useParams();
  const router = useRouter();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [coaching, setCoaching] = useState(null);
  const [coachLoading, setCoachLoading] = useState(false);

  useEffect(() => {
    const cached = sessionStorage.getItem(`mmr:${puuid}`);
    if (cached) {
      setData(JSON.parse(cached));
      setLoading(false);
      return;
    }
    fetch(`/api/profile/${puuid}`)
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(d => { setData(d); setLoading(false); })
      .catch(() => { setLoading(false); toast.error('Profile not found - search again'); router.push('/'); });
  }, [puuid]);

  async function getCoaching() {
    setCoachLoading(true);
    try {
      const res = await fetch('/api/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ puuid }),
      });
      const d = await res.json();
      if (d.coaching?.error) {
        toast.error('AI coach: ' + d.coaching.error);
      } else {
        setCoaching(d.coaching);
      }
    } catch (e) {
      toast.error('Coach failed');
    }
    setCoachLoading(false);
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

  const { account, soloEntry, mmr, matchStats = [], champPool = [] } = data;
  const gaugeData = [{ name: 'health', value: mmr?.score ?? 0, fill: gaugeColor(mmr?.score) }];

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
                {soloEntry.tier} {soloEntry.rank} • {soloEntry.leaguePoints} LP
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
                  <div className="text-5xl font-bold" style={{ color: gaugeColor(mmr?.score) }}>{mmr?.score ?? '—'}</div>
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
                    {mmr.signals.map((s, i) => <li key={i}>• {s}</li>)}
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
                <Stat label="Avg KDA" value={mmr?.avgKda?.toFixed(2) ?? '—'} />
                <Stat label="Avg CS/min" value={mmr?.avgCsPerMin?.toFixed(1) ?? '—'} />
                <Stat label="Streak" value={mmr?.streak > 0 ? `W${mmr.streak}` : mmr?.streak < 0 ? `L${Math.abs(mmr.streak)}` : '—'} color={mmr?.streak > 0 ? 'green' : mmr?.streak < 0 ? 'red' : 'gray'} />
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

          {/* AI Prescription */}
          <Card className="border-cyan-500/30 bg-gradient-to-br from-cyan-950/40 to-slate-900/50 lg:col-span-3">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Brain className="h-5 w-5 text-cyan-400" /> The AI Prescription
                  </CardTitle>
                  <CardDescription>GPT-5 reads your stats and prescribes the fix</CardDescription>
                </div>
                {!coaching && (
                  <Button onClick={getCoaching} disabled={coachLoading} className="gap-2 bg-gradient-to-r from-cyan-500 to-blue-600">
                    {coachLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    {coachLoading ? 'Consulting...' : 'Generate Prescription'}
                  </Button>
                )}
              </div>
            </CardHeader>
            {coaching && (
              <CardContent className="grid gap-4 md:grid-cols-3">
                <PrescriptionCard
                  icon={<Target className="h-5 w-5 text-amber-400" />}
                  title={coaching.triage?.title || 'Triage'}
                  body={coaching.triage?.verdict}
                  tags={[
                    coaching.triage?.bestChamp && { label: `Main: ${coaching.triage.bestChamp}`, color: 'green' },
                    coaching.triage?.worstChamp && { label: `Bench: ${coaching.triage.worstChamp}`, color: 'red' },
                  ].filter(Boolean)}
                />
                <PrescriptionCard
                  icon={<TrendingDown className="h-5 w-5 text-rose-400" />}
                  title={coaching.macro?.title || 'Macro Leak'}
                  body={coaching.macro?.verdict}
                  tags={coaching.macro?.primaryLeak ? [{ label: coaching.macro.primaryLeak, color: 'red' }] : []}
                />
                <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-4">
                  <div className="mb-3 flex items-center gap-2">
                    <ShieldAlert className="h-5 w-5 text-cyan-400" />
                    <h3 className="font-semibold">{coaching.fixStrategy?.title || 'Fix Protocol'}</h3>
                  </div>
                  {coaching.fixStrategy?.restrictedPool?.length > 0 && (
                    <div className="mb-3">
                      <div className="text-xs uppercase text-slate-500">Restricted pool</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {coaching.fixStrategy.restrictedPool.map(c => (
                          <Badge key={c} variant="outline" className="border-cyan-500/30 text-cyan-300">{c}</Badge>
                        ))}
                      </div>
                    </div>
                  )}
                  {coaching.fixStrategy?.antiTilt && (
                    <div className="mb-3 text-sm">
                      <span className="text-xs uppercase text-slate-500">Anti-tilt</span>
                      <p className="text-slate-200">{coaching.fixStrategy.antiTilt}</p>
                    </div>
                  )}
                  {coaching.fixStrategy?.threeSteps?.length > 0 && (
                    <ol className="space-y-1 text-sm text-slate-300">
                      {coaching.fixStrategy.threeSteps.map((s, i) => (
                        <li key={i} className="flex gap-2"><span className="font-bold text-cyan-400">{i + 1}.</span>{s}</li>
                      ))}
                    </ol>
                  )}
                </div>
              </CardContent>
            )}
            {!coaching && !coachLoading && (
              <CardContent>
                <p className="text-sm text-slate-400">Click "Generate Prescription" to get your personalized AI coaching plan based on the last {matchStats.length} games.</p>
              </CardContent>
            )}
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
                    <div className="text-xs text-slate-500">{c.games}g • KDA {c.avgKda}</div>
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
                      <TableRow key={m.matchId} className={m.deaths >= 7 ? 'bg-rose-950/30' : ''}>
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
