import multer from "multer";
import os from "os";

// Zap Komunick: only the permanent copy of an accepted ticket attachment
// belongs to the media store. Multer generates random names outside public/.
const receiveTicketFiles = multer({ dest: os.tmpdir() }).array("medias");

export default receiveTicketFiles;
