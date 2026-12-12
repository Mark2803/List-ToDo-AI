'use strict';

// Небольшой клиент к API Vikunja (v1). Только встроенный fetch из Node 22.

class Vikunja {
  constructor({ baseUrl, token, timeoutMs = 3000 }) {
    this.base = baseUrl.replace(/\/+$/, '') + '/api/v1';
    this.token = token;
    this.timeoutMs = timeoutMs;
    this.projectId = null;
    this.tasksPath = null;
  }

  async call(method, path, body) {
    const res = await fetch(this.base + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`Vikunja ${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return text ? JSON.parse(text) : null;
  }

  async defaultProject(configuredId) {
    if (configuredId) return configuredId;
    if (this.projectId) return this.projectId;
    const projects = await this.call('GET', '/projects');
    const p = (projects || []).find((x) => x.id > 0 && !x.is_archived);
    if (!p) throw new Error('В Vikunja нет ни одного проекта');
    this.projectId = p.id;
    return p.id;
  }

  // Все невыполненные задачи. В разных версиях путь /tasks или /tasks/all.
  async openTasks() {
    const qs = '?per_page=250&sort_by=due_date&order_by=asc&filter=' + encodeURIComponent('done = false');
    const paths = this.tasksPath ? [this.tasksPath] : ['/tasks', '/tasks/all'];
    let lastErr;
    for (const p of paths) {
      try {
        const list = await this.call('GET', p + qs);
        this.tasksPath = p;
        return (list || []).filter((t) => !t.done);
      } catch (e) {
        lastErr = e;
        if (e.status !== 404 && e.status !== 405) throw e;
      }
    }
    throw lastErr;
  }

  // Проверка входа пользователя Vikunja (для окна помощника на сайте): токен из браузера → данные пользователя
  async userFromToken(userToken) {
    const res = await fetch(this.base + '/user', {
      headers: { Authorization: `Bearer ${userToken}` },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) return null;
    const u = await res.json().catch(() => null);
    return u && u.id ? u : null;
  }

  createTask(projectId, task) {
    return this.call('PUT', `/projects/${projectId}/tasks`, task);
  }

  getTask(id) {
    return this.call('GET', `/tasks/${id}`);
  }

  // Vikunja перезаписывает задачу целиком, поэтому сначала читаем её, потом меняем поля
  async updateTask(id, changes) {
    const current = await this.call('GET', `/tasks/${id}`);
    return this.call('POST', `/tasks/${id}`, { ...current, ...changes });
  }

  labels() {
    return this.call('GET', '/labels?per_page=200');
  }

  createLabel(title, hexColor) {
    return this.call('PUT', '/labels', { title, hex_color: hexColor });
  }

  addLabel(taskId, labelId) {
    return this.call('PUT', `/tasks/${taskId}/labels`, { label_id: labelId });
  }

  // Сохранённый фильтр (виден в меню слева как отдельный «проект»)
  createFilter(title, filter) {
    return this.call('PUT', '/filters', { title, filters: { filter, filter_include_nulls: false, sort_by: ['priority', 'due_date'], order_by: ['desc', 'asc'] } });
  }

  // Связь «подзадача»: parentId — основная задача, childId — её подзадача
  addSubtask(parentId, childId) {
    return this.call('PUT', `/tasks/${parentId}/relations`, { other_task_id: childId, relation_kind: 'subtask' });
  }

  deleteTask(id) {
    return this.call('DELETE', `/tasks/${id}`);
  }
}

module.exports = { Vikunja };
