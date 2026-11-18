/* Copy business configuration without transferring customer/order records. */
require('@next/env').loadEnvConfig(process.cwd());
const { MongoClient, BSON } = require('mongodb');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const rules = {
  skus: ['sku'],
  recipeformulas: ['sku', 'version'],
  subscriptioncombos: ['name'],
  subscriptionsettings: [],
  invoicesettings: [],
  preorderwindows: ['_id'],
  geoperks: ['name'],
  discountcodes: ['code'],
  inventorybatches: ['batchCode'],
  inventorymovements: ['_id'],
};
const movementFilter = {
  orderPlan: null,
  orderNumber: { $in: ['', null] },
  actorType: { $ne: 'customer' },
  type: { $in: ['opening_balance', 'manual_adjustment', 'batch_added', 'batch_adjusted', 'tracking_disabled'] },
};
const digest = (docs) => createHash('sha256').update(BSON.EJSON.stringify(docs, { relaxed: false })).digest('hex');
const read = (db, name, session) => db.collection(name).find({}, { session }).sort({ _id: 1 }).toArray();

async function main() {
  const client = new MongoClient(process.env.MONGODB_DIRECT_URI || process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  try {
    await client.connect();
    const source = client.db('test');
    const target = client.db('testing');
    const sourceNames = (await source.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name);
    const targetNames = (await target.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name);
    const excluded = targetNames.filter(name => !Object.hasOwn(rules, name));
    const before = {};
    for (const name of excluded) before[name] = digest(await read(target, name));
    const backup = {};
    for (const name of Object.keys(rules)) backup[name] = await read(target, name);
    const backupPath = path.join(os.tmpdir(), `ggh-testing-config-backup-${Date.now()}.json`);
    fs.writeFileSync(backupPath, BSON.EJSON.stringify(backup, { relaxed: false }), { mode: 0o600 });
    console.log(`Destination configuration backup: ${backupPath}`);

    const report = [];
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        report.length = 0;
        for (const [name, keys] of Object.entries(rules)) {
          if (!sourceNames.includes(name)) continue;
          const docs = await source.collection(name).find(name === 'inventorymovements' ? movementFilter : {}, { session }).toArray();
          let inserted = 0, updated = 0;
          for (const sourceDoc of docs) {
            const doc = { ...sourceDoc };
            let filter = Object.fromEntries(keys.map(key => [key, doc[key]]));
            if (!keys.length) {
              const singletons = await target.collection(name).find({}, { session }).toArray();
              if (singletons.length > 1) throw new Error(`Multiple destination singleton settings: ${name}`);
              filter = { _id: singletons[0]?._id || doc._id };
            }
            const existing = await target.collection(name).findOne(filter, { session });
            if (existing) doc._id = existing._id;
            if (name === 'subscriptionsettings') delete doc.deliveryRouteSnapshots;
            if (name === 'preorderwindows') delete doc.deliveryRouteSnapshot;
            if (name === 'skus') doc.inventoryReserved = existing?.inventoryReserved || 0;
            if (name === 'discountcodes') doc.redemptionCount = existing?.redemptionCount || 0;
            // Preserve destination customer-derived route caches on existing settings.
            if (existing && name === 'subscriptionsettings' && existing.deliveryRouteSnapshots !== undefined) doc.deliveryRouteSnapshots = existing.deliveryRouteSnapshots;
            if (existing && name === 'preorderwindows' && existing.deliveryRouteSnapshot !== undefined) doc.deliveryRouteSnapshot = existing.deliveryRouteSnapshot;
            if (name === 'inventorybatches') {
              const sourceSku = await source.collection('skus').findOne({ _id: doc.sku }, { session });
              const targetSku = sourceSku && await target.collection('skus').findOne({ sku: sourceSku.sku }, { session });
              if (!targetSku) throw new Error('Inventory batch SKU could not be mapped');
              doc.sku = targetSku._id;
            }
            await target.collection(name).replaceOne({ _id: doc._id }, doc, { upsert: true, session });
            const actual = await target.collection(name).findOne({ _id: doc._id }, { session });
            if (digest([actual]) !== digest([doc])) throw new Error(`Verification failed: ${name}`);
            if (existing) updated++; else inserted++;
          }
          report.push({ collection: name, sourceDocuments: docs.length, inserted, updated });
        }
        for (const name of excluded) {
          if (digest(await read(target, name, session)) !== before[name]) throw new Error(`Excluded collection changed: ${name}`);
        }
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    } finally { await session.endSession(); }
    for (const row of report) console.log(JSON.stringify(row));
    console.log(JSON.stringify({ verifiedUnchangedCollections: excluded, sourceDatabase: 'test', destinationDatabase: 'testing', strategy: 'merge; preserve destination IDs and destination-only records' }));
  } finally { await client.close(); }
}
main().catch(error => { console.error(`Copy failed: ${error.name}: ${String(error.message).replace(/mongodb(?:\+srv)?:\/\/\S+/g, '[redacted]')}`); process.exitCode = 1; });
