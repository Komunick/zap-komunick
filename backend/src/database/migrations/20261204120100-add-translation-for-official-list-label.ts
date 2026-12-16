import { QueryInterface } from "sequelize";
import {
  translationsDown,
  TranslationsMap,
  translationsUp
} from "../translationFunctions";

// Zap Komunick: label of the list button when the external robot sends options
// on the official channel without its own label (RF-036 and RF-037)
const translationsMap: TranslationsMap = {
  en: { "See options": "See options" },
  de: { "See options": "Optionen ansehen" },
  fr: { "See options": "Voir les options" },
  pt: { "See options": "Ver opções" },
  pt_PT: { "See options": "Ver opções" },
  id: { "See options": "Lihat opsi" },
  it: { "See options": "Vedi opzioni" },
  es: { "See options": "Ver opciones" }
};

export default {
  up: async (queryInterface: QueryInterface) => {
    return translationsUp(translationsMap, queryInterface);
  },
  down: async (queryInterface: QueryInterface) => {
    return translationsDown(translationsMap, queryInterface);
  }
};
