// Generated from LinkeeMem 56f22f2439e1cf904f194ff5a0fffca4fbc571c6 by vendor/linkeemem/rebuild.py.
// Apache-2.0 (engine), BSD-2-Clause (PScript helpers). See the accompanying LICENSE, NOTICE and PScript-LICENSE.
var _pyfunc_list = function (x) {
    var r=[];
    if (typeof x==="object" && !Array.isArray(x)) {x = Object.keys(x)}
    for (var i=0; i<x.length; i++) {
        r.push(x[i]);
    }
    return r;
};
var _pyfunc_op_contains = function op_contains (a, b) { // nargs: 2
    if (b == null) {
    } else if (Array.isArray(b)) {
        for (var i=0; i<b.length; i++) {if (_pyfunc_op_equals(a, b[i]))
                                           return true;}
        return false;
    } else if (b.constructor === Object) {
        for (var k in b) {if (a == k) return true;}
        return false;
    } else if (b.constructor == String) {
        return b.indexOf(a) >= 0;
    } var e = Error('Not a container: ' + b); e.name='TypeError'; throw e;
};
var _pyfunc_op_equals = function op_equals (a, b) { // nargs: 2
    var a_type = typeof a;
    // If a (or b actually) is of type string, number or boolean, we don't need
    // to do all the other type checking below.
    if (a_type === "string" || a_type === "boolean" || a_type === "number") {
        return a == b;
    }

    if (a == null || b == null) {
    } else if (Array.isArray(a) && Array.isArray(b)) {
        var i = 0, iseq = a.length == b.length;
        while (iseq && i < a.length) {iseq = op_equals(a[i], b[i]); i+=1;}
        return iseq;
    } else if (a.constructor === Object && b.constructor === Object) {
        var akeys = Object.keys(a), bkeys = Object.keys(b);
        akeys.sort(); bkeys.sort();
        var i=0, k, iseq = op_equals(akeys, bkeys);
        while (iseq && i < akeys.length)
            {k=akeys[i]; iseq = op_equals(a[k], b[k]); i+=1;}
        return iseq;
    } return a == b;
};
var _pyfunc_op_error = function (etype, msg) { // nargs: 2
    var e = new Error(etype + ': ' + msg);
    e.name = etype
    return e;
};
var _pyfunc_op_instantiate = function (ob, args) { // nargs: 2
    if ((typeof ob === "undefined") ||
            (typeof window !== "undefined" && window === ob) ||
            (typeof global !== "undefined" && global === ob))
            {throw "Class constructor is called as a function.";}
    for (var name in ob) {
        if (Object[name] === undefined &&
            typeof ob[name] === 'function' && !ob[name].nobind) {
            ob[name] = ob[name].bind(ob);
            ob[name].__name__ = name;
        }
    }
    if (ob.__init__) {
        ob.__init__.apply(ob, args);
    }
};
var _pyfunc_op_parse_kwargs = function (arg_names, arg_values, kwargs, strict) { // nargs: 3
    for (var i=0; i<arg_values.length; i++) {
        var name = arg_names[i];
        if (kwargs[name] !== undefined) {
            arg_values[i] = kwargs[name];
            delete kwargs[name];
        }
    }
    if (strict && Object.keys(kwargs).length > 0) {
        throw _pyfunc_op_error('TypeError',
            'Function ' + strict + ' does not accept **kwargs.');
    }
    return kwargs;
};
var _pyfunc_sum = function (x) {  // nargs: 1
    return x.reduce(function(a, b) {return a + b;});
};
var _pyfunc_truthy = function (v) {
    if (v === null || typeof v !== "object") {return v;}
    else if (v.length !== undefined) {return v.length ? v : false;}
    else if (v.byteLength !== undefined) {return v.byteLength ? v : false;}
    else if (v.constructor !== Object) {return true;}
    else {return Object.getOwnPropertyNames(v).length ? v : false;}
};
var _pymeth_append = function (x) { // nargs: 1
    if (!Array.isArray(this)) return this.append.apply(this, arguments);
    this.push(x);
};
var _pymeth_lower = function () { // nargs: 0
    if (this.constructor !== String) return this.lower.apply(this, arguments);
    return this.toLowerCase();
};
var _pymeth_sort = function (key, reverse) { // nargs: 0 1 2
    if (!Array.isArray(this)) return this.sort.apply(this, arguments);
    var comp = function (a, b) {a = key(a); b = key(b);
        if (a<b) {return -1;} if (a>b) {return 1;} return 0;};
    comp = Boolean(key) ? comp : undefined;
    this.sort(comp);
    if (reverse) this.reverse();
};
var _pymeth_split = function (sep, count) { // nargs: 0, 1 2
    if (this.constructor !== String) return this.split.apply(this, arguments);
    if (sep === '') {var e = Error('empty sep'); e.name='ValueError'; throw e;}
    sep = (sep === undefined) ? /\s/ : sep;
    if (count === undefined) { return this.split(sep); }
    var res = [], i = 0, index1 = 0, index2 = 0;
    while (i < count && index1 < this.length) {
        index2 = this.indexOf(sep, index1);
        if (index2 < 0) { break; }
        res.push(this.slice(index1, index2));
        index1 = index2 + sep.length || 1;
        i += 1;
    }
    res.push(this.slice(index1));
    return res;
};
var AuthorizedSnapshot, CommandStore, MemoryService, RankedSource, _row_to_item, _score_lexical, forgetDocument, recallDocuments, saveDocument, service, sum_hits;
MemoryService = function () {
    _pyfunc_op_instantiate(this, arguments);
}
MemoryService.prototype._base_class = Object;
MemoryService.prototype.__name__ = "MemoryService";

MemoryService.prototype.save = async function (content) {
    var kind, metadata, profile, scope, session_id, stub1_kw_values;
    stub1_kw_values = ["profile", null, null, "fact", null];
    if (arguments.length == 1 && typeof arguments[0] == 'object' && Object.keys(arguments[0]).toString() == 'flx_args,flx_kwargs') {
        _pyfunc_op_parse_kwargs(['scope', 'profile', 'session_id', 'kind', 'metadata'], stub1_kw_values, arguments[0].flx_kwargs, '');
        content = arguments[0].flx_args[0];
    }
    scope = stub1_kw_values[0];
    profile = stub1_kw_values[1];
    session_id = stub1_kw_values[2];
    kind = stub1_kw_values[3];
    metadata = stub1_kw_values[4];
    return await this.long_term.save({flx_args: [content], flx_kwargs: {scope: scope, profile: (_pyfunc_truthy(profile) || ((_pyfunc_op_equals(scope, "profile"))? (this._default_profile) : (null))), session_id: session_id, kind: kind, metadata: metadata}});
};

MemoryService.prototype.recall = async function (query) {
    var allowed, effective_profile, effective_session, hits, include_archived, kinds, profile, scope_filter, session_id, stub2_kw_values, top_k;
    stub2_kw_values = [null, null, 8, null, null, false];
    if (arguments.length == 1 && typeof arguments[0] == 'object' && Object.keys(arguments[0]).toString() == 'flx_args,flx_kwargs') {
        _pyfunc_op_parse_kwargs(['profile', 'session_id', 'top_k', 'kinds', 'scope_filter', 'include_archived'], stub2_kw_values, arguments[0].flx_kwargs, '');
        query = arguments[0].flx_args[0];
    }
    profile = stub2_kw_values[0];
    session_id = stub2_kw_values[1];
    top_k = stub2_kw_values[2];
    kinds = stub2_kw_values[3];
    scope_filter = stub2_kw_values[4];
    include_archived = stub2_kw_values[5];
    allowed = ((scope_filter === null))? (null) : (_pyfunc_list(scope_filter));
    effective_profile = (((allowed === null) || _pyfunc_op_contains("profile", allowed)))? (_pyfunc_truthy(profile) || this._default_profile) : (null);
    effective_session = (((allowed === null) || _pyfunc_op_contains("session", allowed)))? (session_id) : (null);
    hits = await this.long_term.recall({flx_args: [query], flx_kwargs: {profile: effective_profile, session_id: effective_session, top_k: top_k, kinds: kinds, scope_filter: scope_filter, include_archived: include_archived}});
    return (function list_comprehension (iter0) {var res = [];var h, i0;if ((typeof iter0 === "object") && (!Array.isArray(iter0))) {iter0 = Object.keys(iter0);}for (i0=0; i0<iter0.length; i0++) {h = iter0[i0];{res.push(h.model_dump());}}return res;}).call(this, hits);
};

MemoryService.prototype.forget = async function (item_id) {
    var hard, stub3_kw_values;
    stub3_kw_values = [false];
    if (arguments.length == 1 && typeof arguments[0] == 'object' && Object.keys(arguments[0]).toString() == 'flx_args,flx_kwargs') {
        _pyfunc_op_parse_kwargs(['hard'], stub3_kw_values, arguments[0].flx_kwargs, '');
        item_id = arguments[0].flx_args[0];
    }
    hard = stub3_kw_values[0];
    return await this.long_term.forget({flx_args: [item_id], flx_kwargs: {hard: hard}});
};


_score_lexical = function flx__score_lexical (rows) {
    var content, hits, lc, lexical_query, out, qvec, row, score, stub4_kw_values, stub5_, stub5_i0, stub5_iter0, stub5_t, stub6_seq, stub7_itr, terms;
    stub4_kw_values = [null, ""];
    if (arguments.length == 1 && typeof arguments[0] == 'object' && Object.keys(arguments[0]).toString() == 'flx_args,flx_kwargs') {
        _pyfunc_op_parse_kwargs(['qvec', 'lexical_query'], stub4_kw_values, arguments[0].flx_kwargs, 'flx__score_lexical');
        rows = arguments[0].flx_args[0];
    }
    qvec = stub4_kw_values[0];
    lexical_query = stub4_kw_values[1];
    stub5_ = [];stub5_iter0 = _pymeth_split.call(_pymeth_lower.call(lexical_query));if ((typeof stub5_iter0 === "object") && (!Array.isArray(stub5_iter0))) {stub5_iter0 = Object.keys(stub5_iter0);}for (stub5_i0=0; stub5_i0<stub5_iter0.length; stub5_i0++) {stub5_t = stub5_iter0[stub5_i0];if (!(stub5_t)) {continue;}{stub5_.push(stub5_t);}}
    terms = stub5_;
    out = [];
    stub6_seq = rows;
    if ((typeof stub6_seq === "object") && (!Array.isArray(stub6_seq))) { stub6_seq = Object.keys(stub6_seq);}
    for (stub7_itr = 0; stub7_itr < stub6_seq.length; stub7_itr += 1) {
        row = stub6_seq[stub7_itr];
        content = row[6];
        lc = _pymeth_lower.call(content);
        hits = sum_hits((function list_comprehension (iter0) {var res = [];var t, i0;if ((typeof iter0 === "object") && (!Array.isArray(iter0))) {iter0 = Object.keys(iter0);}for (i0=0; i0<iter0.length; i0++) {t = iter0[i0];if (!(_pyfunc_op_contains(t, lc))) {continue;}{res.push(1);}}return res;}).call(this, terms));
        score = hits / Math.max(terms.length, 1);
        _pymeth_append.call(out, ([score, _row_to_item({flx_args: [row], flx_kwargs: {score: score}})]));
    }
    return out;
};

"Host bindings for the embedded long-term service. The caller supplies authorized storage.";
sum_hits = function flx_sum_hits (values) {
    return (values.length)? (_pyfunc_sum(values)) : (0);
};

CommandStore = function () {
    _pyfunc_op_instantiate(this, arguments);
}
CommandStore.prototype._base_class = Object;
CommandStore.prototype.__name__ = "CommandStore";

CommandStore.prototype.__init__ = function (commit) {
    this.commit = commit;
    this.receipt = null;
    return null;
};

CommandStore.prototype.save = async function (content) {
    var kind, metadata, profile, scope, session_id, stub8_kw_values;
    stub8_kw_values = ["", null, null, "", null];
    if (arguments.length == 1 && typeof arguments[0] == 'object' && Object.keys(arguments[0]).toString() == 'flx_args,flx_kwargs') {
        _pyfunc_op_parse_kwargs(['scope', 'profile', 'session_id', 'kind', 'metadata'], stub8_kw_values, arguments[0].flx_kwargs, '');
        content = arguments[0].flx_args[0];
    }
    scope = stub8_kw_values[0];
    profile = stub8_kw_values[1];
    session_id = stub8_kw_values[2];
    kind = stub8_kw_values[3];
    metadata = stub8_kw_values[4];
    this.receipt = await this.commit(scope, profile, content);
    return this.receipt.id;
};

CommandStore.prototype.forget = async function (item_id) {
    var hard, stub9_kw_values;
    stub9_kw_values = [false];
    if (arguments.length == 1 && typeof arguments[0] == 'object' && Object.keys(arguments[0]).toString() == 'flx_args,flx_kwargs') {
        _pyfunc_op_parse_kwargs(['hard'], stub9_kw_values, arguments[0].flx_kwargs, '');
        item_id = arguments[0].flx_args[0];
    }
    hard = stub9_kw_values[0];
    this.receipt = await this.commit(item_id, hard);
    return true;
};


RankedSource = function () {
    _pyfunc_op_instantiate(this, arguments);
}
RankedSource.prototype._base_class = Object;
RankedSource.prototype.__name__ = "RankedSource";

RankedSource.prototype.__init__ = function (key) {
    this.key = key;
    return null;
};

RankedSource.prototype.model_dump = function () {
    return this.key;
};


_row_to_item = function flx__row_to_item (row) {
    var score, stub10_kw_values;
    stub10_kw_values = [0];
    if (arguments.length == 1 && typeof arguments[0] == 'object' && Object.keys(arguments[0]).toString() == 'flx_args,flx_kwargs') {
        _pyfunc_op_parse_kwargs(['score'], stub10_kw_values, arguments[0].flx_kwargs, 'flx__row_to_item');
        row = arguments[0].flx_args[0];
    }
    score = stub10_kw_values[0];
    return new RankedSource(row[0]);
};

AuthorizedSnapshot = function () {
    _pyfunc_op_instantiate(this, arguments);
}
AuthorizedSnapshot.prototype._base_class = Object;
AuthorizedSnapshot.prototype.__name__ = "AuthorizedSnapshot";

AuthorizedSnapshot.prototype.__init__ = function (materials) {
    var stub11_, stub11_i0, stub11_iter0, stub11_m;
    stub11_ = [];stub11_iter0 = materials;if ((typeof stub11_iter0 === "object") && (!Array.isArray(stub11_iter0))) {stub11_iter0 = Object.keys(stub11_iter0);}for (stub11_i0=0; stub11_i0<stub11_iter0.length; stub11_i0++) {stub11_m = stub11_iter0[stub11_i0];{stub11_.push([stub11_m.key, null, null, null, null, null, stub11_m.text]);}}
    this.rows = stub11_;
    return null;
};

AuthorizedSnapshot.prototype.recall = async function (query) {
    var include_archived, kinds, profile, scope_filter, scored, session_id, stub12_kw_values, top_k;
    stub12_kw_values = [null, null, 8, null, null, false];
    if (arguments.length == 1 && typeof arguments[0] == 'object' && Object.keys(arguments[0]).toString() == 'flx_args,flx_kwargs') {
        _pyfunc_op_parse_kwargs(['profile', 'session_id', 'top_k', 'kinds', 'scope_filter', 'include_archived'], stub12_kw_values, arguments[0].flx_kwargs, '');
        query = arguments[0].flx_args[0];
    }
    profile = stub12_kw_values[0];
    session_id = stub12_kw_values[1];
    top_k = stub12_kw_values[2];
    kinds = stub12_kw_values[3];
    scope_filter = stub12_kw_values[4];
    include_archived = stub12_kw_values[5];
    scored = _score_lexical({flx_args: [this.rows], flx_kwargs: {qvec: null, lexical_query: query}});
    _pymeth_sort.call(scored, ((function (pair) {return -pair[0];}).bind(this)), false);
    return (function list_comprehension (iter0) {var res = [];var pair, i0;if ((typeof iter0 === "object") && (!Array.isArray(iter0))) {iter0 = Object.keys(iter0);}for (i0=0; i0<iter0.length; i0++) {pair = iter0[i0];{res.push(pair[1]);}}return res;}).call(this, scored.slice(0,top_k));
};


service = function flx_service (store) {
    var memory;
    memory = new MemoryService();
    memory.long_term = store;
    memory._default_profile = null;
    return memory;
};

saveDocument = async function flx_saveDocument (scope, profile, text, commit) {
    var store;
    store = new CommandStore(commit);
    await (service(store).save)({flx_args: [text], flx_kwargs: {scope: scope, profile: profile, kind: "summary"}});
    return store.receipt;
};

forgetDocument = async function flx_forgetDocument (key, commit) {
    var store;
    store = new CommandStore(commit);
    await (service(store).forget)({flx_args: [key], flx_kwargs: {hard: true}});
    return store.receipt;
};

recallDocuments = async function flx_recallDocuments (query, materials) {
    return await ((service(new AuthorizedSnapshot(materials))).recall)(query.slice(0,500));
};

export { saveDocument, forgetDocument, recallDocuments };
