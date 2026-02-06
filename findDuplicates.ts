import * as dotenv from 'dotenv';
import { MongoClient, Document } from 'mongodb';
import { createLoggerFunc } from './services/logger';
dotenv.config();

const MONGO_URI = process.env.MONGO_URI;
const DB_NAME = process.env.DB_NAME;

const COLLECTION_NAME = 'history';
const FIELDS_TO_MATCH = ['companyRef', 'productRef', 'invoiceId', 'batchNumber']; // Поля, по которым ищем дубликаты

async function main(): Promise<void> {
  if (!MONGO_URI || !DB_NAME) {
    console.log('⚠️ Missing required environment variables!');
    return;
  }

  const logger = createLoggerFunc();

  const client = new MongoClient(MONGO_URI, {
    tls: true,
    tlsCAFile: `${__dirname}/certs/ca.crt`,
  });

  try {
    await client.connect();
    console.log('✅ Successfully connect to DB!');

    // await logger('test');

    const db = client.db(DB_NAME);
    const collection = db.collection(COLLECTION_NAME);

    // Формируем объект _id для группировки динамически
    const groupFields: Record<string, string> = {};
    FIELDS_TO_MATCH.forEach((field) => {
      groupFields[field] = `$${field}`;
    });

    const pipeline: Document[] = [
      {
        // Группируем по выбранным полям
        $group: {
          _id: groupFields,
          count: { $sum: 1 },
          ids: { $push: '$_id' }, // Сохраняем ID всех найденных дублей
        },
      },
      {
        // Оставляем только те группы, где больше 1 документа
        $match: {
          count: { $gt: 1 },
        },
      },
      {
        // Сортируем по количеству (самые частые дубли в начале)
        $sort: { count: -1 },
      },
    ];

    console.log('⏳ Aggregation of documents into groups...');
    const duplicates = await collection.aggregate(pipeline).toArray();

    console.log(`🔍 Duplicate groups found: ${duplicates.length}`);

    if (duplicates.length !== 0) {
      let record = `--- Коллекция ${COLLECTION_NAME.toUpperCase()} ---\n`;
      record += `Количество групп: ${duplicates.length}\n`

      duplicates.forEach((doc, index) => {
        record += `\nГруппа ${index + 1}\n`
        record += `Поля: ${JSON.stringify(doc._id)}\n`
        record += `Количество: ${doc.count}\n`
        record += `ID документов:\n  ${doc.ids.join('\n  ')}\n`
      });

      await logger(record);
    }
  } catch (error) {
    console.error('❌ Error:', error);
  } finally {
    console.log('⏳ Closing DB connection...');
    await client.close();
    console.log('✅ Connection closed.');
  }
}

main();
