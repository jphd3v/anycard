/* global localStorage */
module.exports = async (browser, { url }) => {
  const page = await browser.newPage();
  try {
    await page.goto(url);
    await page.evaluate((showLobby) => {
      localStorage.clear();
      if (showLobby) localStorage.setItem("anycard:welcome_seen", "true");
    }, new URL(url).searchParams.has("audit"));
  } finally {
    await page.close();
  }
};
