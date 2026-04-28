'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import { Activity, Brain, ShieldAlert, Target, Stethoscope, Loader2 } from 'lucide-react';

const CLUSTERS = [
  { v: 'americas', l: 'Americas' },
  { v: 'europe', l: 'Europe' },
  { v: 'asia', l: 'Asia' },
  { v: 'sea', l: 'SEA' },
];

const HERO_BG = 'https://images.unsplash.com/photo-1580322455823-5813ab2aba7e?crop=entropy&cs=srgb&fm=jpg&ixid=M3w3NDQ2Mzl8MHwxfHNlYXJjaHw0fHxlc3BvcnRzJTIwbmVvbiUyMGFyZW5hfGVufDB8fHxibHVlfDE3NzY5NDc2Mzd8MA&ixlib=rb-4.1.0&q=85';

export default function Home() {
  const router = useRouter();
  const [riotId, setRiotId] = useState('');
  const [cluster, setCluster] = useState('americas');
  const [loading, setLoading] = useState(false);

  async function handleDiagnose(e) {
    e?.preventDefault?.();
    if (!riotId.includes('#')) {
      toast.error('Use format: GameName#TagLine');
      return;
    }
    const [gameName, tagLine] = riotId.split('#');
    if (!gameName.trim() || !tagLine.trim()) {
      toast.error('Invalid Riot ID');
      return;
    }
    setLoading(true);
    const t = toast.loading('Diagnosing MMR... fetching 20 ranked games');
    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameName: gameName.trim(), tagLine: tagLine.trim(), cluster }),
      });
      const data = await res.json();
      toast.dismiss(t);
      if (!res.ok) {
        toast.error(data.message || data.error || 'Analysis failed');
        setLoading(false);
        return;
      }
      toast.success('Diagnosis complete');
      const payload = encodeURIComponent(JSON.stringify(data));
      sessionStorage.setItem(`mmr:${data.puuid}`, JSON.stringify(data));
      router.push(`/dashboard/${data.puuid}`);
    } catch (err) {
      toast.dismiss(t);
      toast.error('Network error');
      setLoading(false);
    }
  }

  return (
    <main className="relative min-h-screen overflow-hidden">
      <div
        className="absolute inset-0 -z-10 bg-cover bg-center"
        style={{ backgroundImage: `linear-gradient(to bottom, rgba(5,8,24,0.75), rgba(5,8,24,0.97)), url(${HERO_BG})` }}
      />
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,rgba(56,189,248,0.15),transparent_50%)]" />

      <nav className="container mx-auto flex items-center justify-between py-6">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-400 to-blue-600 shadow-lg shadow-cyan-500/30">
            <Stethoscope className="h-5 w-5 text-white" />
          </div>
          <span className="text-xl font-bold tracking-tight">MMR-Medic</span>
        </div>
        <div className="hidden gap-6 text-sm text-muted-foreground md:flex">
          <a href="#how" className="hover:text-foreground">How it works</a>
          <a href="#features" className="hover:text-foreground">Features</a>
        </div>
      </nav>

      <section className="container mx-auto px-4 pt-16 pb-24 text-center md:pt-28">
        <div className="mx-auto mb-4 inline-flex items-center gap-2 rounded-full border border-cyan-500/20 bg-cyan-500/5 px-4 py-1.5 text-xs font-medium text-cyan-300">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-400" />
          AI Diagnostic • Powered by GPT-5
        </div>
        <h1 className="bg-gradient-to-b from-white to-slate-400 bg-clip-text text-5xl font-bold tracking-tight text-transparent md:text-7xl">
          Diagnose your ruined MMR.
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-lg text-slate-300 md:text-xl">
          Stuck on +18 / -22 LP? We analyze your last 20 ranked games, score your MMR health, and prescribe the exact protocol to fix your climb.
        </p>

        <form onSubmit={handleDiagnose} className="mx-auto mt-10 flex max-w-2xl flex-col gap-3 rounded-2xl border border-white/10 bg-slate-950/60 p-3 backdrop-blur-xl md:flex-row">
          <Input
            value={riotId}
            onChange={e => setRiotId(e.target.value)}
            placeholder="GameName#TagLine"
            className="h-12 flex-1 border-0 bg-transparent text-base focus-visible:ring-0"
            disabled={loading}
          />
          <Select value={cluster} onValueChange={setCluster} disabled={loading}>
            <SelectTrigger className="h-12 w-full border-0 bg-white/5 md:w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CLUSTERS.map(r => (
                <SelectItem key={r.v} value={r.v}>{r.l}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="submit"
            disabled={loading}
            className="h-12 bg-gradient-to-r from-cyan-500 to-blue-600 px-8 font-semibold shadow-lg shadow-cyan-500/30 hover:from-cyan-400 hover:to-blue-500"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Diagnose MMR'}
          </Button>
        </form>
        <p className="mt-3 text-xs text-slate-500">
          Example: <button onClick={() => { setRiotId('Faker#KR1'); setCluster('asia'); }} className="underline hover:text-slate-300">Faker#KR1</button> · We auto-detect the exact platform (NA1/EUW1/KR...) from your PUUID.
        </p>

        <div id="features" className="mx-auto mt-24 grid max-w-5xl gap-4 md:grid-cols-3">
          {[
            { icon: Activity, title: 'MMR Health Gauge', desc: 'Quantified 0-100 score exposing deflated, tilting, or healthy MMR states.' },
            { icon: Brain, title: 'AI Prescription', desc: 'GPT-5 reads your champion pool, KDA, and deaths to hand you 3 fixes.' },
            { icon: ShieldAlert, title: 'Anti-Tilt Protocol', desc: 'Hard rules: stop at 2 losses, restrict champion pool, dodge protocols.' },
          ].map(f => (
            <Card key={f.title} className="border-white/10 bg-slate-950/60 backdrop-blur">
              <CardHeader>
                <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-cyan-500/10 text-cyan-400">
                  <f.icon className="h-5 w-5" />
                </div>
                <CardTitle className="text-lg">{f.title}</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-slate-400">{f.desc}</CardContent>
            </Card>
          ))}
        </div>
      </section>
    </main>
  );
}
