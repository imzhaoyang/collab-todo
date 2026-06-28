const { initDb, closeDb } = require("../db");

initDb()
  .then(() => {
    console.log("Database schema is ready.");
  })
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
