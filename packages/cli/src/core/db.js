import mongoose from 'mongoose';

const DEFAULT_MONGO_URI = 'mongodb://127.0.0.1:27018/prview';

/**
 * Connect to the PRView MongoDB state database.
 * @param {string} [uri]
 */
export async function connectDB(uri = process.env.PRVIEW_MONGO_URI || process.env.MONGO_URI || DEFAULT_MONGO_URI) {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }
  await mongoose.connect(uri);
  return mongoose.connection;
}

/**
 * Disconnect from MongoDB if connected.
 */
export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
