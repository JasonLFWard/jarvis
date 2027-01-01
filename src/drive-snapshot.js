export class DriveSnapshotRepository {
  constructor(client, { filename, label, empty, validate }) {
    this.client = client;
    this.filename = filename;
    this.label = label;
    this.empty = empty;
    this.validate = validate;
  }

  async read() {
    const params = new URLSearchParams({
      spaces: "appDataFolder",
      q: `name = '${this.filename}' and trashed = false`,
      fields: "nextPageToken,files(id,version)",
      pageSize: "2",
    });
    const result = await this.client.request(`https://www.googleapis.com/drive/v3/files?${params}`);
    if (!Array.isArray(result.files)) throw new Error("Google Drive returned an invalid file list.");
    if (result.nextPageToken || result.files.length > 1) {
      throw new Error(`Multiple Jayvis ${this.label.toLowerCase()} files exist in Google Drive. Sync stopped to protect your data.`);
    }
    if (!result.files.length) return { data: this.empty(), sha: null, id: null };
    const { id, version } = result.files[0];
    if (typeof id !== "string" || typeof version !== "string") throw new Error(`Google Drive returned invalid ${this.label.toLowerCase()} file details.`);
    const data = await this.client.request(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`);
    return { data: this.validate(data), sha: version, id };
  }

  async syncSnapshot(base, data) {
    this.validate(base);
    this.validate(data);
    const current = await this.read();
    if (JSON.stringify(current.data) === JSON.stringify(data)) return current;
    if (JSON.stringify(current.data) !== JSON.stringify(base)) {
      throw new Error(`${this.label} data changed on another device. Pending local changes were retained; resolve the conflict before syncing.`);
    }
    return this.write(current, data);
  }

  async write(current, data) {
    this.validate(data);
    if (JSON.stringify(data) === JSON.stringify(current.data)) return current;
    const content = JSON.stringify(data);
    if (new TextEncoder().encode(content).length > 1_000_000) throw new Error(`${this.label} data exceeds 1 MB; nothing was saved.`);
    let response;
    if (current.id) {
      response = await this.client.request(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(current.id)}?uploadType=media&fields=id,version`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: content,
      });
    } else {
      const boundary = `jayvis-${crypto.randomUUID()}`;
      const metadata = JSON.stringify({ name: this.filename, parents: ["appDataFolder"], mimeType: "application/json" });
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--\r\n`;
      response = await this.client.request("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,version", {
        method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body,
      });
    }
    if (typeof response.id !== "string" || typeof response.version !== "string") {
      throw new Error("Google Drive did not confirm the save. Refresh before retrying.");
    }
    return { data, sha: response.version, id: response.id };
  }
}
