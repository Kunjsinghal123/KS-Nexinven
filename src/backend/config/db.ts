
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

let replSet: MongoMemoryReplSet | null = null;
let connectionPromise: Promise<typeof mongoose> | null = null;

// MongoDB connection status
export function getDatabaseStatus() {
  const states: Record<number, string> = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };

  return {
    connected: mongoose.connection.readyState === 1,
    state: states[mongoose.connection.readyState] || 'unknown',
    database: mongoose.connection.name || null,
    host: mongoose.connection.host || null,
    port: mongoose.connection.port || null,
  };
}

// Database connection event monitoring
mongoose.connection.on('connected', () => {
  console.log(
    `MongoDB Connected: ${mongoose.connection.name}`
  );
});

mongoose.connection.on('disconnected', () => {
  console.warn('MongoDB Disconnected');
});

mongoose.connection.on('error', (error) => {
  console.error('MongoDB Connection Error:', error.message);
});

mongoose.connection.on('reconnected', () => {
  console.log('MongoDB Reconnected Successfully');
});

// Connect MongoDB
export async function connectDatabase(
  options?: { ephemeral?: boolean }
): Promise<typeof mongoose> {

  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  connectionPromise = (async () => {
    let uri = process.env.MONGODB_URI?.trim();

    if (!uri) {
      const usePersistence =
        !options?.ephemeral &&
        process.env.NODE_ENV !== 'test';

      const dataDir = path.resolve(
        process.cwd(),
        '.data',
        'mongodb'
      );

      if (usePersistence) {
        fs.mkdirSync(dataDir, { recursive: true });

        const wtFile = path.join(dataDir, 'WiredTiger.wt');
        const turtleFile = path.join(dataDir, 'WiredTiger.turtle');
        const hasZeroByteWt =
          (fs.existsSync(wtFile) && fs.statSync(wtFile).size === 0) ||
          (fs.existsSync(turtleFile) && fs.statSync(turtleFile).size === 0);

        if (hasZeroByteWt) {
          const backupDir = `${dataDir}-corrupt-${Date.now()}`;
          console.warn(`Detected incomplete MongoDB WiredTiger snapshot in ${dataDir}; archiving to ${backupDir} and reinitializing.`);
          fs.renameSync(dataDir, backupDir);
          fs.mkdirSync(dataDir, { recursive: true });
        }

        const startPersistent = async () =>
          MongoMemoryReplSet.create({
            replSet: {
              count: 1,
              storageEngine: 'wiredTiger',
              dbName: 'nexinven',
            },
            instanceOpts: [
              {
                dbPath: dataDir,
                storageEngine: 'wiredTiger',
              },
            ],
          });

        try {
          replSet = await startPersistent();
        } catch (error) {
          console.error('Persistent MongoDB startup failed, resetting data directory and retrying:', error);
          const backupDir = `${dataDir}-corrupt-${Date.now()}`;
          try {
            if (fs.existsSync(dataDir)) fs.renameSync(dataDir, backupDir);
            fs.mkdirSync(dataDir, { recursive: true });
            replSet = await startPersistent();
          } catch (retryError) {
            console.error('Persistent MongoDB retry failed:', retryError);
            throw new Error('MongoDB could not start. Check MongoDB installation and configuration.');
          }
        }
      } else {
        replSet = await MongoMemoryReplSet.create({
          replSet: {
            count: 1,
            dbName: 'nexinven',
          },
        });
      }

      uri = replSet.getUri('nexinven');
    }

    mongoose.set('strictQuery', true);

    const conn = await mongoose.connect(uri, {
      maxPoolSize: 20,
      serverSelectionTimeoutMS: 10000,
    });

    // Verify actual database response
    await mongoose.connection.db!.command({ ping: 1 });

    console.log('--------------------------------');
    console.log('NEXINVEN DATABASE CONNECTED');
    console.log('Database:', mongoose.connection.name);
    console.log('Host:', mongoose.connection.host);
    console.log('Status:', getDatabaseStatus().state);
    console.log('MongoDB Ping: SUCCESS');
    console.log('--------------------------------');

    return conn;
  })();

  try {
    return await connectionPromise;
  } catch (error) {
    connectionPromise = null;

    if (replSet) {
      await replSet.stop().catch(() => {});
      replSet = null;
    }

    throw error;
  }
}

// Disconnect MongoDB
export async function disconnectDatabase(): Promise<void> {
  connectionPromise = null;

  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }

  if (replSet) {
    await replSet.stop();
    replSet = null;
  }
}

// ACID transaction support
export async function runInTransaction<T>(
  work: (session: mongoose.ClientSession) => Promise<T>
): Promise<T> {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('MongoDB is not connected');
  }

  const session = await mongoose.startSession();

  try {
    let result!: T;

    await session.withTransaction(async () => {
      result = await work(session);
    });

    return result;
  } finally {
    await session.endSession();
  }
}
