import { MongoClient } from 'mongodb';

const dbName = process.env.DB_NAME || 'mmr_medic';
const globalForMongo = globalThis;

function getClientPromise() {
  const uri = process.env.MONGO_URL?.trim();
  if (!uri) throw new Error('MONGO_URL_MISSING');
  if (!globalForMongo._mongoClientPromise) {
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 8000,
    });
    globalForMongo._mongoClientPromise = client.connect();
  }
  return globalForMongo._mongoClientPromise;
}

export async function getDb() {
  const c = await getClientPromise();
  return c.db(dbName);
}
