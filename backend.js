(() => {
  const config = window.GRASSI_CONFIG || { mode: 'demo' };
  const sessionKey = 'grassi.session.v1';
  let session = null;
  let businessId = null;

  const paymentMethod = value => ({Dinheiro:'Efectivo','Transferência':'Transferencia','Cartão':'Tarjeta','Cartão débito':'Tarjeta débito','Cartão crédito':'Tarjeta crédito'}[value] || value);
  const json = value => value == null ? null : JSON.stringify(value);
  const fromSnake = row => {
    if (!row) return row;
    const out = {};
    for (const [key, value] of Object.entries(row)) out[key.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = value;
    return out;
  };

  async function request(path, options = {}) {
    if (!config.supabaseUrl || !config.supabasePublishableKey) throw new Error('Supabase não configurado');
    const headers = {
      apikey: config.supabasePublishableKey,
      'Content-Type': 'application/json',
      Prefer: options.prefer || 'return=representation',
      ...(session?.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : {}),
      ...(options.headers || {})
    };
    const response = await fetch(`${config.supabaseUrl}${path}`, { ...options, headers, body: json(options.body) });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const error = new Error(payload.message || payload.error_description || payload.hint || `Erro ${response.status}`);
      error.status = response.status;
      error.code = payload.code || '';
      throw error;
    }
    if (response.status === 204) return null;
    return response.json().catch(() => null);
  }

  async function login(email, password) {
    if (config.mode !== 'supabase') {
      const account = (config.demoUsers || []).find(user => user.email.toLowerCase() === email.toLowerCase() && user.password === password);
      if (!account) throw new Error('Correo o contraseña incorrectos');
      session = { accessToken: 'demo', refreshToken: '', userId: account.role === 'admin' ? 'demo-admin' : 'demo-employee', email: account.email, name: account.name, role: account.role, businessId: 'demo-business' };
      businessId = session.businessId;
      localStorage.setItem(sessionKey, JSON.stringify(session));
      return session;
    }
    const auth = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
    const memberships = await request(`/rest/v1/memberships?select=business_id,role,display_name,active,must_change_password&user_id=eq.${auth.user.id}&active=is.true&limit=1`, { headers: { Authorization: `Bearer ${auth.access_token}` } });
    if (!memberships?.length) throw new Error('El usuario no está vinculado a una empresa activa');
    const member = memberships[0];
    session = { accessToken: auth.access_token, refreshToken: auth.refresh_token, expiresAt: Date.now() + auth.expires_in * 1000, userId: auth.user.id, email: auth.user.email, name: member.display_name || auth.user.email, role: member.role, businessId: member.business_id, mustChangePassword: Boolean(member.must_change_password) };
    businessId = member.business_id;
    localStorage.setItem(sessionKey, JSON.stringify(session));
    return session;
  }

  async function refresh() {
    if (config.mode !== 'supabase' || !session?.refreshToken || Date.now() < (session.expiresAt || 0) - 60000) return session;
    const auth = await request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session.refreshToken } });
    session = { ...session, accessToken: auth.access_token, refreshToken: auth.refresh_token, expiresAt: Date.now() + auth.expires_in * 1000 };
    localStorage.setItem(sessionKey, JSON.stringify(session));
    return session;
  }

  async function restoreSession() {
    try { session = JSON.parse(localStorage.getItem(sessionKey) || 'null'); } catch { session = null; }
    if (!session) return null;
    businessId = session.businessId;
    try { await refresh(); return session; } catch { logout(); return null; }
  }

  function logout() { session = null; businessId = null; localStorage.removeItem(sessionKey); }
  const isRemote = () => config.mode === 'supabase' && Boolean(config.supabaseUrl && config.supabasePublishableKey);
  const scoped = table => `/rest/v1/${table}?business_id=eq.${businessId}`;

  async function loadAll(path) {
    const rows=[];let offset=0;
    for(;;){const page=await request(`${path}&limit=1000&offset=${offset}`);rows.push(...page);if(page.length<1000)return rows;offset+=page.length;}
  }
  async function loadWorkspace() {
    if (!isRemote()) return null;
    await refresh();
    const [businesses, products, clients, ledger, memberships, sales, items, cash, settings, generatedDocuments, reversals] = await Promise.all([
      request(`/rest/v1/businesses?select=*&id=eq.${businessId}&limit=1`),
      request(`${scoped('products')}&select=*&order=name.asc`),
      request(`${scoped('clients')}&select=*&order=name.asc`),
      loadAll(`${scoped('client_ledger')}&select=*&order=created_at.asc,id.asc`),
      request(`${scoped('memberships')}&select=*&active=is.true&order=display_name.asc`),
      loadAll(`${scoped('sales')}&select=*&order=created_at.desc,id.asc`),
      loadAll(`${scoped('sale_items')}&select=*&order=id.asc`),
      loadAll(`${scoped('cash_movements')}&select=*&order=created_at.desc,id.asc`),
      request(`${scoped('business_settings')}&select=*&limit=1`),
      request(`${scoped('generated_documents')}&select=*&order=created_at.desc&limit=200`),
      loadAll(`${scoped('sale_reversals')}&select=*&order=created_at.desc,id.asc`)
    ]);
    const business = businesses?.[0] || {};
    let auditLogs = [];
    if (session?.role === 'admin') {
      try { auditLogs = await loadAuditLogs(); } catch { auditLogs = []; }
    }
    const ledgerByClient = Object.groupBy ? Object.groupBy(ledger, x => x.client_id) : ledger.reduce((a, x) => ((a[x.client_id] ||= []).push(x), a), {});
    const itemsBySale = items.reduce((a, x) => ((a[x.sale_id] ||= []).push(x), a), {});
    return {
      settings: { businessName: business.name || 'GRASSI', legalName: business.legal_name || '', nit: business.tax_id || '', email: business.email || '', phone: business.phone || '', address: business.address || '', postalCode: business.postal_code || '', city: business.city || '', currency: business.currency || 'Bs', language: settings?.[0]?.theme?.language || 'es', accent: settings?.[0]?.theme?.accent || '#0098f9', appearance: settings?.[0]?.theme || {}, posLayout: settings?.[0]?.pos_layout || {}, ...(settings?.[0]?.app_config || {}) },
      products: products.map(row => ({ ...fromSnake(row), id: row.id, image: row.image_url || '', minStock: Number(row.min_stock), wholesale: Number(row.wholesale_price), price: Number(row.price), cost: Number(row.cost), stock: Number(row.stock) })),
      clients: clients.map(row => ({ ...fromSnake(row), id: row.id, photo: row.avatar_url || '', balance: Number(row.balance), purchases: Number(row.purchases), total: Number(row.total_purchased), ledger: (ledgerByClient[row.id] || []).map(entry => ({ id: entry.id, date: entry.effective_at || entry.created_at, type: entry.kind, description: entry.description, amount: Number(entry.amount), paymentMethod: entry.payment_method || '', reference: entry.reference || '', saleId: entry.sale_id || null })) })),
      employees: memberships.map(row => ({ id: row.user_id, name: row.display_name, role: row.job_title || (row.role === 'admin' ? 'Administrador' : 'Funcionario'), email: row.email || '', phone: row.phone || '', document: row.document || '', admin: row.role === 'admin', supervisor: row.supervisor, permissions: row.permissions || {}, mustChangePassword: Boolean(row.must_change_password), active: row.active !== false, sales: Number(row.sales_count || 0), total: Number(row.sales_total || 0), ticket: Number(row.average_ticket || 0), goal: Number(row.goal_progress || 0), photo: row.avatar_url || '' })),
      sales: sales.map(row => ({ debtWrittenOff:Number(row.debt_written_off||0),returnedTotal:Number(row.returned_total||0),refundedTotal:Number(row.refunded_total||0),isDeleted:Boolean(row.is_deleted), id: row.sale_number, uuid: row.id, clientSaleId: row.client_sale_id || row.id, clientId: row.client_id || null, date: row.created_at, client: row.client_name || 'Consumidor final', employee: row.seller_name || '', employeeId: row.seller_id, items: (itemsBySale[row.id] || []).reduce((n, x) => n + Number(x.quantity), 0), amountPaid: Number(row.amount_paid || 0), lastPaymentMethod:row.last_payment_method||'', subtotal: Number(row.subtotal), discountTotal: Number(row.discount), total: Number(row.total), received: row.payment_method === 'Cuenta cliente' ? 0 : Number(row.total), change: 0, payment: row.payment_method, status: row.status || (row.payment_method === 'Cuenta cliente' ? 'pending' : 'completed'), type: row.kind || 'Venta', notes: row.notes || '', receiptItems: (itemsBySale[row.id] || []).map(item => ({ lineId:item.id,returnedQty:Number(item.returned_quantity||0),returnedAmount:Number(item.returned_amount||0), id: item.product_id, productId: item.product_id, code: item.product_code || '', name: item.product_name, qty: Number(item.quantity), quantity: Number(item.quantity), basePrice: Number(item.base_price ?? item.unit_price), price: Number(item.unit_price), unitPrice: Number(item.unit_price), discountType: item.discount_type || 'percent', discountValue: Number(item.discount_value ?? item.discount ?? 0), discount: Number(item.discount || 0), total: Number(item.total) })), syncStatus: 'synced' })),
      cash: cash.map(row => ({ id: row.id, saleId: row.sale_id || null, date: row.created_at, type: row.kind, description: row.description, amount: Number(row.amount), paymentMethod:row.payment_method||'', employee: row.employee_name || '' })), closings: (generatedDocuments||[]).filter(row=>row.snapshot?.cashClosing).map(row=>row.snapshot.cashClosing),
      generatedDocuments: (generatedDocuments || []).map(row => ({ id: row.id, clientDocumentId: row.client_document_id, documentNumber: row.document_number, documentType: row.document_type, title: row.title, sourceType: row.source_type, sourceId: row.source_id, periodStart: row.period_start, periodEnd: row.period_end, createdAt: row.created_at, createdBy: row.created_by, snapshot: row.snapshot || {}, syncStatus: 'synced' })),
      auditLogs, reversals
    };
  }

  async function upsert(table, record, conflict = 'id') {
    if (!isRemote()) return record;
    const rows = await request(`/rest/v1/${table}?on_conflict=${conflict}`, { method: 'POST', prefer: 'resolution=merge-duplicates,return=representation', body: { ...record, business_id: businessId } });
    return rows?.[0] || record;
  }

  async function saveProduct(product) { return upsert('products', { id: product.id.length === 36 ? product.id : undefined, code: product.code, ean: product.ean, name: product.name, category: product.category, stock: product.stock, min_stock: product.minStock, cost: product.cost, price: product.price, wholesale_price: product.wholesale, unit: product.unit, notes: product.notes, image_url: product.image || null }); }
  async function saveClient(client) { return upsert('clients', { id: client.id.length === 36 ? client.id : undefined, code: client.code, name: client.name, customer_type: client.type, phone: client.phone, address: client.address || '', document: client.document, city: client.city, birthdate: client.birthdate || null, balance: client.balance, notes: client.notes, avatar_url: client.photo || null }); }
  async function updateClientDetails(clientId,details) {
    if (!isRemote()) return details;
    if (!navigator.onLine) throw Error('Conéctese para guardar los datos del cliente');
    await refresh();
    const rows=await request(`${scoped('clients')}&id=eq.${encodeURIComponent(clientId)}`,{method:'PATCH',body:{name:details.name,address:details.address,document:details.document,phone:details.phone}});
    if (!rows?.length) throw Error('No fue posible actualizar el cliente');
    return fromSnake(rows[0]);
  }
  async function saveBusiness(settings) {
    if (!isRemote()) return settings;
    const rows = await request(`/rest/v1/businesses?id=eq.${businessId}`, { method: 'PATCH', body: { name: settings.businessName, legal_name: settings.legalName, tax_id: settings.nit, email: settings.email || null, phone: settings.phone, address: settings.address || null, postal_code: settings.postalCode || null, city: settings.city, currency: 'Bs' } });
    return rows?.[0] || settings;
  }
  async function saveSettings(settings) { const { appearance, posLayout, language, accent } = settings, appConfig = { options: settings.options || {}, wholesale: Boolean(settings.wholesale), cashClosing: settings.cashClosing || {}, documentTemplates: settings.documentTemplates || {}, watermarkOpacity: settings.watermarkOpacity, logo: settings.logo || '', email: settings.email || '', address: settings.address || '', postalCode: settings.postalCode || '', website: settings.website || '', zone: settings.zone || '', pointOfSale: settings.pointOfSale || '', authorizationCode: settings.authorizationCode || '', saleReceiptTemplate: settings.saleReceiptTemplate === 'modern' ? 'modern' : 'classic-form' }; return upsert('business_settings', { theme: { ...(appearance || { accent }), language: language || 'es' }, pos_layout: posLayout || {}, app_config: appConfig }, 'business_id'); }
  async function updateCredentials({ email, password }) {
    if (!isRemote()) throw new Error('La cuenta de demostración no tiene credenciales remotas');
    const body = {};
    if (email && email.toLowerCase() !== session?.email?.toLowerCase()) body.email = email.trim().toLowerCase();
    if (password) body.password = password;
    if (!Object.keys(body).length) throw new Error('No hay cambios para guardar');
    const user = await request('/auth/v1/user', { method: 'PUT', body });
    if (password) {
      await request('/rest/v1/rpc/complete_password_change', { method: 'POST', body: { p_business_id: businessId } });
      session.mustChangePassword = false;
    }
    if (user?.email) session.email = user.email;
    localStorage.setItem(sessionKey, JSON.stringify(session));
    return user;
  }
  async function manageEmployee(employee) {
    if (!isRemote()) throw new Error('Gestión remota no configurada');
    return request('/functions/v1/manage-user', { method: 'POST', body: { ...employee, businessId } });
  }
  async function recordLedger(clientId, kind, amount, description, options = {}) { if (!isRemote()) return null; return request('/rest/v1/rpc/record_client_movement_v2', { method: 'POST', body: { p_business_id: businessId, p_client_id: clientId, p_kind: kind, p_amount: amount, p_description: description, p_effective_at: options.date || null, p_payment_method: options.paymentMethod || null, p_reference: options.reference || null, p_sale_id: options.saleId || null } }); }
  async function registerSale(payload) { if (!isRemote()) return null; await request('/rest/v1/rpc/register_sale', { method: 'POST', headers: { 'X-Idempotency-Key': payload.clientSaleId || '' }, body: { p_business_id: businessId, p_client_id: payload.clientId || null, p_payment_method: payload.payment, p_items: payload.items, p_notes: payload.notes || null, p_client_sale_id: payload.clientSaleId, p_kind: payload.kind || 'Venta' } }); const rows = await request(`${scoped('sales')}&client_sale_id=eq.${encodeURIComponent(payload.clientSaleId)}&select=id,sale_number&limit=1`); return rows?.[0] ? { saleId: rows[0].id, saleNumber: rows[0].sale_number } : null; }
  async function collectAccountPayment(payload) {
    if (!isRemote()) return null;
    if (!navigator.onLine) throw Error('Conéctese a internet para registrar el pago');
    await refresh();
    return request('/rest/v1/rpc/collect_account_payment', {method:'POST', body:{p_business_id:businessId,p_client_id:payload.clientId,p_sale_id:payload.saleId||null,p_amount:payload.amount,p_method:paymentMethod(payload.method),p_note:payload.note||null,p_request_id:payload.requestId}});
  }
  async function collectSelectedPayments(payload) {
    if (!isRemote()) return null;
    if (!navigator.onLine) throw Error('Conéctese a internet para registrar el pago');
    await refresh();
    return request('/rest/v1/rpc/collect_selected_payments', {method:'POST',body:{p_business_id:businessId,p_client_id:payload.clientId,p_payments:payload.payments,p_method:paymentMethod(payload.method),p_note:payload.note||null}});
  }
  async function addCashMovements(movements) {
    if (!isRemote() || !movements.length) return movements;
    if (!navigator.onLine) throw Error('Conéctese a internet para abrir la caja');
    const rows=await request('/rest/v1/cash_movements',{method:'POST',prefer:'return=representation',body:movements.map(m=>({id:m.id,business_id:businessId,kind:m.type,description:m.description,amount:m.amount,employee_id:session.userId,employee_name:m.employee,created_at:m.date}))});
    return rows.map(row=>({id:row.id,date:row.created_at,type:row.kind,description:row.description,amount:Number(row.amount),employee:row.employee_name}));
  }
  async function updateSale(payload) { if (!isRemote()) return null; return request('/rest/v1/rpc/update_sale', { method: 'POST', body: { p_business_id: businessId, p_sale_id: payload.saleId, p_client_id: payload.clientId || null, p_items: payload.items, p_notes: payload.notes || null } }); }
  async function reverseSale(payload) {
    if (!isRemote()) return null;
    if (!navigator.onLine) throw Error('Conéctese a internet para cancelar o devolver una venta');
    await refresh();
    const result = await request('/rest/v1/rpc/reverse_sale', { method: 'POST', body: {
      p_business_id: businessId, p_sale_id: payload.saleId, p_action: payload.action,
      p_items: payload.items, p_method: paymentMethod(payload.method), p_reason: payload.reason,
      p_request_id: payload.requestId, p_pin: payload.pin
    } });
    if (result?.error) throw Error(result.error);
    return result;
  }
  async function adjustClientBalance(payload) {
    if (!isRemote()) throw Error('Esta corrección requiere conexión al servidor');
    if (!navigator.onLine) throw Error('Conéctese para corregir el saldo');
    await refresh();
    const result = await request('/rest/v1/rpc/admin_adjust_client_balance', {method:'POST',body:{p_business_id:businessId,p_client_id:payload.clientId,p_target_debt:payload.targetDebt,p_expected_balance:payload.expectedBalance,p_reason:payload.reason,p_password:payload.password,p_request_id:payload.requestId}});
    if(result?.error) throw Error(result.error);
    return result;
  }
  async function saveGeneratedDocument(record) { if (!isRemote()) return { ...record, syncStatus: 'local' }; return request('/rest/v1/rpc/save_generated_document', { method: 'POST', body: { p_business_id: businessId, p_client_document_id: record.clientDocumentId, p_document_type: record.documentType, p_title: record.title, p_source_type: record.sourceType || null, p_source_id: record.sourceId || null, p_period_start: record.periodStart || null, p_period_end: record.periodEnd || null, p_snapshot: record.snapshot || {} } }); }
  async function ensureTrainingProduct() { if (!isRemote() || session?.role !== 'admin') return null; return upsert('products', { code: 'TEST-000000', ean: null, name: 'Producto test', category: 'Tutorial', stock: 100, min_stock: 0, cost: 0, price: 100, wholesale_price: 100, unit: 'Unidad', notes: 'Producto para practicar el flujo del PDV sin afectar los resultados reales.', image_url: './assets/training-product.svg', active: true }, 'business_id,code'); }
  async function addCashMovement(movement) { return upsert('cash_movements', { kind: movement.type, description: movement.description, amount: movement.amount, employee_name: session?.name || '' }); }
  async function recordAudit(entry) { if (!isRemote()) return null; return request('/rest/v1/rpc/record_audit_event', { method: 'POST', body: { p_business_id: businessId, p_module: entry.module || 'Sistema', p_action: entry.action, p_details: entry.details || null, p_level: entry.level || 'info', p_terminal_id: entry.terminalId || null, p_channel: entry.channel || null, p_user_agent: entry.userAgent || null } }); }
  async function loadAuditLogs() { if (!isRemote() || session?.role !== 'admin') return []; const rows = await request(`${scoped('audit_logs')}&select=*&order=created_at.desc&limit=2000`); return (rows || []).map(row => ({ id: row.id, date: row.created_at, userId: row.user_id, user: row.user_name, email: row.user_email, role: row.user_role, module: row.module, action: row.action, details: row.details, level: row.level, terminalId: row.terminal_id, channel: row.channel, userAgent: row.user_agent })); }
  async function registerDevice(device, isLogin = false) {
    const local = { id: device.terminalId, terminalId: device.terminalId, userId: session?.userId, userName: session?.name, userEmail: session?.email, deviceType: device.deviceType, platform: device.platform, browser: device.browser, userAgent: device.userAgent, channel: device.channel, firstSeen: new Date().toISOString(), lastSeen: new Date().toISOString(), lastLogin: new Date().toISOString() };
    if (!isRemote()) return local;
    const result = await request('/rest/v1/rpc/register_connected_device', { method: 'POST', body: { p_business_id: businessId, p_terminal_id: device.terminalId, p_device_type: device.deviceType, p_platform: device.platform, p_browser: device.browser, p_user_agent: device.userAgent, p_channel: device.channel, p_is_login: Boolean(isLogin) } });
    return fromSnake(Array.isArray(result) ? result[0] : result) || local;
  }
  async function loadDevices() { if (!isRemote() || session?.role !== 'admin') return []; const rows = await request(`${scoped('connected_devices')}&select=*&order=last_seen.desc`); return (rows || []).map(fromSnake); }

  window.GrassiBackend = { adjustClientBalance, login, logout, restoreSession, loadWorkspace, saveProduct, saveClient, updateClientDetails, saveBusiness, saveSettings, updateCredentials, manageEmployee, recordLedger, registerSale, updateSale, reverseSale, collectAccountPayment, collectSelectedPayments, addCashMovements, saveGeneratedDocument, ensureTrainingProduct, addCashMovement, recordAudit, loadAuditLogs, registerDevice, loadDevices, isRemote, getSession: () => session, getBusinessId: () => businessId };
})();
