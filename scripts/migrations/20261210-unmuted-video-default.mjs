import mongoose from "mongoose";

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error("MONGODB_URI is required. Load the production environment before running this migration.");
  process.exit(1);
}

try {
  await mongoose.connect(uri, process.env.MONGODB_DATABASE ? { dbName: process.env.MONGODB_DATABASE } : {});
  const result = await mongoose.connection.collection("user_settings").updateMany(
    { "playback.muteByDefault": { $ne: false } },
    { $set: { "playback.muteByDefault": false } },
  );
  console.log(`Updated ${result.modifiedCount} account setting record(s). Videos now default to sound enabled.`);
} catch (error) {
  console.error("Could not update video playback defaults:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
