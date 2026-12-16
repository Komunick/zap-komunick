import { Op, Transaction } from "sequelize";
import TicketTraking from "../../models/TicketTraking";
import sequelize from "../../database";

interface Params {
  ticketId: number;
  companyId: number;
  whatsappId?: number;
  userId?: number;
  channel?: string;
  transaction?: Transaction;
}

const FindOrCreateATicketTrakingService = async ({
  ticketId,
  companyId,
  whatsappId,
  userId,
  transaction: outer
}: Params): Promise<TicketTraking> => {
  const findOrCreate = async (transaction: Transaction) => {
    const ticketTraking = await TicketTraking.findOne({
      where: {
        ticketId,
        rated: false,
        expired: false,
        finishedAt: {
          [Op.is]: null
        }
      },
      transaction
    });

    if (ticketTraking) {
      return ticketTraking;
    }

    const newRecord = await TicketTraking.create(
      {
        ticketId,
        companyId,
        whatsappId,
        userId
      },
      { transaction }
    );

    return newRecord;
  };
  return outer ? findOrCreate(outer) : sequelize.transaction(findOrCreate);
};

export default FindOrCreateATicketTrakingService;
