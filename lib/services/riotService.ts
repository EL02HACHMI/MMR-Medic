import {
  fetchMatchesChunked,
  getChampionMastery,
  getLeagueEntries,
  getMatchDetail,
  getMatchTimeline,
  getPlayerPlatform,
  getPuuidByRiotId,
  getRankedSoloMatchIds,
} from '@/lib/riot-api';

export const riotService = {
  getPuuidByRiotId,
  getPlayerPlatform,
  getLeagueEntries,
  getRankedSoloMatchIds,
  fetchMatchesChunked,
  getMatchDetail,
  getMatchTimeline,
  getChampionMastery,
};

export type RiotService = typeof riotService;
