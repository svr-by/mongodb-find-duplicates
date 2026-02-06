import * as dotenv from 'dotenv';
import { MongoClient, Document, ObjectId } from 'mongodb';
import { createLoggerFunc } from './services/logger';
dotenv.config();

interface IHistory extends Document {
  _id: ObjectId;
  companyRef: ObjectId;
  productRef: ObjectId;
  invoiceId?: string;
  batchNumber?: string;
  logs: IHistoryLog[];
}

interface IHistoryLog {
  action: string;
  actionId?: string;
  actionTime: number;
  employeeName: string;
  storageName?: string;
  senderName?: string;
  recipientName?: string;
  size?: string;
  remainingQty?: number;
}

interface IGroup {
  _id: Record<string, string>;
  count: number;
  docs: IHistory[];
}

const MONGO_URI = process.env.MONGO_URI;
const DB_NAME = process.env.DB_NAME;

const COLLECTION_NAME = 'history';
const FIELDS_TO_MATCH = ['companyRef', 'productRef', 'invoiceId', 'batchNumber']; // Поля, по которым ищем дубликаты

async function main(): Promise<void> {
  if (!MONGO_URI || !DB_NAME) {
    console.error('⚠️ Missing required environment variables!');
    process.exit(1);
  }

  const logger = createLoggerFunc();

  const client = new MongoClient(MONGO_URI, {
    tls: true,
    tlsCAFile: `${__dirname}/certs/ca.crt`,
  });

  try {
    await client.connect();
    console.log('✅ Successfully connect to DB!');

    const db = client.db(DB_NAME);
    const collection = db.collection(COLLECTION_NAME);

    // Формируем объект _id для группировки динамически
    const groupFields: Record<string, string> = {};
    FIELDS_TO_MATCH.forEach((field) => {
      groupFields[field] = `$${field}`;
    });

    const pipeline = [
      {
        // Группируем по выбранным полям
        $group: {
          _id: groupFields,
          count: { $sum: 1 },
          docs: { $push: '$$ROOT' },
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
    const duplicates = await collection.aggregate<IGroup>(pipeline).toArray();

    console.log(`🔍 Duplicate groups found: ${duplicates.length}`);

    const deleteIds: ObjectId[] = [];
    const updateDocs: IHistory[] = [];

    if (duplicates.length !== 0) {
      await logger(
        `--- Коллекция ${COLLECTION_NAME.toUpperCase()} ---\nКоличество групп: ${duplicates.length}\n`,
      );

      for (let i = 0; i < duplicates.length; i++) {
        const group = duplicates[i];
        let record = `Группа ${i + 1}\n`;
        record += `Поля: ${JSON.stringify(group._id)}\n`;
        record += `Количество: ${group.count}\n`;

        const sortedDocs = group.docs.sort(
          (a, b) => a._id.getTimestamp().getTime() - b._id.getTimestamp().getTime(),
        );

        record += `Документы:\n${group.docs.map((d) => `  ${JSON.stringify({ id: d._id.toString(), logsLength: d.logs.length })}`).join('\n')}\n`;

        const [original, ...toDelete] = sortedDocs;

        original.logs.push(...toDelete.map((h) => h.logs).flat());

        record += `Сохранить: ${JSON.stringify({ id: original._id.toString(), logsLength: original.logs.length })}\n`;
        record += `Удалить:\n  ${toDelete.map((d) => d._id.toString()).join('\n  ')}\n`;

        await logger(record);

        deleteIds.push(...toDelete.map((d) => d._id));
        updateDocs.push(original);
      }

      const operations = updateDocs.map((d) => ({
        updateOne: {
          filter: { _id: d._id },
          update: { $set: { logs: d.logs.sort((a, b) => a.actionTime - b.actionTime) } },
        },
      }));

      const updateResult = await collection.bulkWrite(operations);
      const deleteResult = await collection.deleteMany({ _id: { $in: deleteIds } });

      console.log(
        `✅ Updated docs: ${updateResult.modifiedCount}, deleted docs: ${deleteResult.deletedCount}`,
      );
      await logger(
        `Обновлено документов: ${updateResult.modifiedCount}\nУдалено документов: ${deleteResult.deletedCount}`,
      );
    }
  } catch (error) {
    console.error('❌ Error:', error);
  } finally {
    console.log('⏳ Closing DB connection...');
    try {
      await client.close();
      console.log('✅ Connection closed.');
    } catch (closeError) {
      console.error('❌ Error closing DB connection:', closeError);
    }
  }
}

main();
