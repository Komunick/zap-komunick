import { col, fn, literal, Op, where } from "sequelize";
import sequelize from "../../database";
import AppError from "../../errors/AppError";
import Contact from "../../models/Contact";
import Message from "../../models/Message";
import ShowTicketService from "../TicketServices/ShowTicketService";
import AuthorizeTicketContextService from "../TicketServices/AuthorizeTicketContextService";
import {
  loadConversationHistoryScope,
  notReaction
} from "./ConversationHistoryScope";
import {
  parseSearchOffset,
  parseSearchTerm,
  SearchExcerpt,
  searchExcerpt,
  SEARCH_PAGE_SIZE
} from "../../helpers/ConversationSearch";

// Zap Komunick: a word or a phrase inside one conversation (docs/PRD.md,
// RF-041). Same access and same history fence as the conversation itself.

interface Request {
  ticketId: string;
  companyId: number;
  userId: string | number;
  term: unknown;
  offset?: unknown;
}

export interface MessageSearchResult {
  id: string;
  ticketId: number;
  createdAt: Date;
  fromMe: boolean;
  senderName: string | null;
  isNote: boolean;
  excerpt: SearchExcerpt;
}

interface Response {
  results: MessageSearchResult[];
  total: number;
  hasMore: boolean;
}

// Accents go first: where the database is in the "C" locale, `lower` does not
// touch "Ç" or "Ã".
const plain = (value: unknown) =>
  fn("lower", fn("immutable_unaccent", value as string));

// `strpos`, not LIKE: "%", "_" and "\" are ordinary characters of the text.
// The term goes in already escaped because `fn` doubles each "$" of its text
// arguments.
export const bodyContains = (term: string) =>
  where(
    fn(
      "strpos",
      plain(fn("regexp_replace", col("Message.body"), "\\s+", " ", "g")),
      plain(literal(sequelize.escape(term)))
    ),
    { [Op.gt]: 0 } as never
  );

const SearchMessagesService = async ({
  ticketId,
  companyId,
  userId,
  term: typed,
  offset: requestedOffset
}: Request): Promise<Response> => {
  const { viewer } = await AuthorizeTicketContextService(ticketId, {
    userId,
    companyId
  });

  const term = parseSearchTerm(typed);
  if (!term) {
    throw new AppError("ERR_SEARCH_TERM_TOO_SHORT", 400);
  }
  const offset = parseSearchOffset(requestedOffset);

  const ticket = await ShowTicketService(ticketId, companyId);
  const { fence } = await loadConversationHistoryScope(
    ticket,
    viewer,
    companyId
  );

  const filter = { [Op.and]: [...fence, notReaction, bodyContains(term)] };
  // the term is what the client and the team wrote: it stays out of the log
  const [total, messages] = await Promise.all([
    Message.count({ where: filter, logging: false }),
    Message.findAll({
      where: filter,
      attributes: [
        "id",
        "ticketId",
        "body",
        "fromMe",
        "mediaType",
        "createdAt"
      ],
      include: [
        {
          model: Contact,
          as: "contact",
          attributes: ["id", "name"],
          where: { companyId },
          required: false
        }
      ],
      order: [
        ["createdAt", "DESC"],
        ["id", "DESC"]
      ],
      limit: SEARCH_PAGE_SIZE,
      offset,
      logging: false
    })
  ]);

  return {
    results: messages.map(message => ({
      id: message.id,
      ticketId: message.ticketId,
      createdAt: message.createdAt,
      fromMe: message.fromMe,
      senderName: message.fromMe ? null : message.contact?.name || null,
      isNote: message.mediaType === "transferNote",
      excerpt: searchExcerpt(message.body, term)
    })),
    total,
    hasMore: offset + messages.length < total
  };
};

export default SearchMessagesService;
