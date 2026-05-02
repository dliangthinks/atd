import React, { useState, useEffect, useMemo } from 'react';
import { Archive, Calendar, Users, CheckCircle, Clock, TrendingUp, ChevronDown, ChevronUp, FileText, MessageSquare } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { SkeletonArchiveCard } from './SkeletonLoader';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import duration from 'dayjs/plugin/duration';

dayjs.extend(relativeTime);
dayjs.extend(duration);

const ARCHIVE_POLL_MS = 30_000; // re-check every 30 s

function ConversationHistory({ inboxes }) {
  const messages = useMemo(() => {
    const all = [];
    Object.entries(inboxes).forEach(([agent, inbox]) => {
      const msgs = inbox.messages || [];
      msgs.forEach(msg => {
        all.push({ ...msg, _recipient: agent });
      });
    });
    all.sort((a, b) => {
      const ta = a.timestamp || a.createdAt || a.sentAt || 0;
      const tb = b.timestamp || b.createdAt || b.sentAt || 0;
      return new Date(ta) - new Date(tb);
    });
    return all;
  }, [inboxes]);

  if (messages.length === 0) return null;

  return (
    <div>
      <h4 className="text-lg font-semibold text-white mb-3 flex items-center gap-2">
        <MessageSquare className="h-5 w-5 text-orange-400" />
        Conversation History
        <span className="text-sm font-normal text-gray-400">({messages.length} messages)</span>
      </h4>
      <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
        {messages.map((msg, idx) => {
          const ts = msg.timestamp || msg.createdAt || msg.sentAt;
          const from = msg.from || msg.sender || msg.agentId || '?';
          const to = msg._recipient;
          const body = msg.content || msg.body || msg.message || msg.text || JSON.stringify(msg);
          return (
            <div key={idx} className="rounded-lg p-3 text-sm" style={{ backgroundColor: 'rgba(31,41,55,0.6)', border: '1px solid rgba(55,65,81,0.5)' }}>
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <span className="font-medium text-orange-300">{from}</span>
                <span className="text-gray-500">→</span>
                <span className="font-medium text-blue-300">{to}</span>
                {ts && (
                  <span className="text-gray-500 text-xs ml-auto">{dayjs(ts).format('MMM D HH:mm:ss')}</span>
                )}
              </div>
              <p className="text-gray-300 whitespace-pre-wrap break-words leading-relaxed">{typeof body === 'string' ? body : JSON.stringify(body, null, 2)}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ArchiveViewer() {
  const [archives, setArchives] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [expandedArchive, setExpandedArchive] = useState(null);
  const [selectedArchiveDetails, setSelectedArchiveDetails] = useState(null);
  const [detailsError, setDetailsError] = useState(null);
  const [lastRefreshed, setLastRefreshed] = useState(null);

  useEffect(() => {
    fetchArchives();
    const interval = setInterval(fetchArchives, ARCHIVE_POLL_MS);
    return () => clearInterval(interval);
  }, []);

  const fetchArchives = async () => {
    try {
      setLoading(true);
      const response = await apiFetch('/api/archive');
      if (!response.ok) {
        throw new Error('Failed to fetch archives');
      }
      const data = await response.json();
      setArchives(data.archives || []);
      setError(null);
      setLastRefreshed(new Date());
    } catch (err) {
      setError(err.message);
      console.error('Error fetching archives:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchArchiveDetails = async (filename) => {
    try {
      setDetailsError(null);
      const response = await apiFetch(`/api/archive/${encodeURIComponent(filename)}`);
      if (!response.ok) {
        throw new Error('Failed to fetch archive details');
      }
      const data = await response.json();
      setSelectedArchiveDetails(data);
    } catch (err) {
      console.error('Error fetching archive details:', err);
      setDetailsError(err.message || 'Failed to load archive details');
    }
  };

  const toggleExpand = async (filename) => {
    if (expandedArchive === filename) {
      setExpandedArchive(null);
      setSelectedArchiveDetails(null);
      setDetailsError(null);
    } else {
      setExpandedArchive(filename);
      await fetchArchiveDetails(filename);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <SkeletonArchiveCard key={i} lines={2} />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="card border-l-4 border-l-red-500">
        <div className="flex items-center gap-3 text-red-400">
          <Archive className="h-6 w-6" />
          <div>
            <h3 className="font-semibold">Error Loading Archives</h3>
            <p className="text-sm text-gray-400 mt-1">{error}</p>
          </div>
        </div>
      </div>
    );
  }

  if (archives.length === 0) {
    return (
      <div className="card">
        <div className="text-center py-12">
          <Archive className="h-16 w-16 text-gray-600 mx-auto mb-4" />
          <h3 className="text-xl font-semibold text-white mb-2">
            No Archived Teams Yet
          </h3>
          <p className="text-gray-400">
            No archived teams yet. Teams are archived when they complete.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="card border-l-4 border-l-purple-500" style={{ background: 'linear-gradient(to right, rgba(88,28,135,0.2), transparent)' }}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-lg" style={{ backgroundColor: 'rgba(168,85,247,0.2)' }}>
              <Archive className="h-6 w-6 text-purple-400" />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-white">Team Archive</h2>
              <p className="text-gray-400 text-sm mt-1">
                History of completed agent teams and their accomplishments
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div style={{ textAlign: 'right' }}>
              <div className="px-4 py-2 rounded-lg" style={{ backgroundColor: 'rgba(168,85,247,0.2)' }}>
                <span className="text-2xl font-bold text-purple-400">{archives.length}</span>
                <span className="text-sm text-gray-400 ml-2">archived</span>
              </div>
              {lastRefreshed && (
                <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                  Updated {dayjs(lastRefreshed).fromNow()}
                </p>
              )}
            </div>
            <button
              onClick={fetchArchives}
              title="Refresh archives"
              aria-label="Refresh archives"
              style={{
                padding: '8px',
                borderRadius: '8px',
                background: 'rgba(168,85,247,0.15)',
                border: '1px solid rgba(168,85,247,0.3)',
                color: '#a855f7',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
              }}
            >
              <TrendingUp style={{ width: '16px', height: '16px' }} />
            </button>
          </div>
        </div>
      </div>

      {/* Archive List */}
      {archives.map((archive, index) => (
        <div
          key={archive.filename}
          className="card border-l-4 border-l-purple-500 hover:border-l-purple-400 transition-all duration-300"
        >
          {/* Archive Header */}
          <div className="flex items-start justify-between mb-4">
            <div className="flex-1">
              <div className="flex items-center gap-3 mb-2">
                <h3 className="text-xl font-bold text-white">{archive.overview?.split('"')[1] || 'Unknown Team'}</h3>
                <span className="px-3 py-1 text-purple-400 text-xs font-medium rounded-full" style={{ backgroundColor: 'rgba(168,85,247,0.2)' }}>
                  #{index + 1}
                </span>
              </div>
              <p className="text-gray-300 text-sm leading-relaxed">{archive.overview}</p>
            </div>
            <button
              onClick={() => toggleExpand(archive.filename)}
              className="ml-4 p-2 hover:bg-gray-700 rounded-lg transition-colors flex-shrink-0"
              aria-label={expandedArchive === archive.filename ? "Collapse details" : "Expand details"}
              aria-expanded={expandedArchive === archive.filename}
            >
              {expandedArchive === archive.filename ? (
                <ChevronUp className="h-5 w-5 text-gray-400" />
              ) : (
                <ChevronDown className="h-5 w-5 text-gray-400" />
              )}
            </button>
          </div>

          {/* Archive Stats */}
          <div className="flex flex-wrap gap-3 mb-4">
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg" style={{ backgroundColor: 'rgba(55,65,81,0.5)' }}>
              <Calendar className="h-4 w-4 text-purple-400" />
              <span className="text-sm text-gray-300">
                {dayjs(archive.archivedAt).format('MMM D, YYYY')}
              </span>
              <span className="text-xs text-gray-500">
                ({dayjs(archive.archivedAt).fromNow()})
              </span>
            </div>

            {archive.members && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg" style={{ backgroundColor: 'rgba(55,65,81,0.5)' }}>
                <Users className="h-4 w-4 text-blue-400" />
                <span className="text-sm text-gray-300">
                  {Array.isArray(archive.members) ? archive.members.length : 0} members
                </span>
              </div>
            )}

            {archive.accomplishments && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg" style={{ backgroundColor: 'rgba(55,65,81,0.5)' }}>
                <CheckCircle className="h-4 w-4 text-green-400" />
                <span className="text-sm text-gray-300">
                  {archive.accomplishments.length} completed
                </span>
              </div>
            )}

            {archive.duration && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg" style={{ backgroundColor: 'rgba(55,65,81,0.5)' }}>
                <Clock className="h-4 w-4 text-orange-400" />
                <span className="text-sm text-gray-300">
                  {archive.duration}
                </span>
              </div>
            )}
          </div>

          {/* Quick Summary */}
          {archive.created && (
            <div className="rounded-lg p-3 mb-4" style={{ backgroundColor: 'rgba(31,41,55,0.5)' }}>
              <p className="text-sm text-gray-400 flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-purple-400" />
                {archive.created}
              </p>
            </div>
          )}

          {/* Expanded Details */}
          {expandedArchive === archive.filename && (
            <div className="mt-4 pt-4 border-t border-gray-700 space-y-4 animate-fadeIn">
              {/* Details error */}
              {detailsError && (
                <div role="alert" className="p-3 rounded-lg text-sm" style={{ color: '#f87171', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)' }}>
                  Error loading details: {detailsError}
                </div>
              )}
              {/* Team Members */}
              {archive.members && archive.members.length > 0 && (
                <div>
                  <h4 className="text-lg font-semibold text-white mb-3 flex items-center gap-2">
                    <Users className="h-5 w-5 text-blue-400" />
                    Team Members
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {archive.members.map((member, idx) => (
                      <div key={idx} className="rounded-lg p-3 flex items-center gap-3" style={{ backgroundColor: 'rgba(31,41,55,0.5)' }}>
                        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center text-white font-semibold text-sm">
                          {member.split(' ')[0]?.[0] || '?'}
                        </div>
                        <span className="text-sm text-gray-300">{member}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Accomplishments */}
              {archive.accomplishments && archive.accomplishments.length > 0 && (
                <div>
                  <h4 className="text-lg font-semibold text-white mb-3 flex items-center gap-2">
                    <CheckCircle className="h-5 w-5 text-green-400" />
                    Key Accomplishments
                  </h4>
                  <div className="space-y-2">
                    {archive.accomplishments.map((accomplishment, idx) => (
                      <div key={idx} className="rounded-lg p-3 flex items-start gap-3" style={{ backgroundColor: 'rgba(31,41,55,0.5)' }}>
                        <CheckCircle className="h-4 w-4 text-green-400 mt-0.5 flex-shrink-0" />
                        <span className="text-sm text-gray-300 leading-relaxed">
                          {accomplishment.replace('✅ ', '')}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Conversation History */}
              {selectedArchiveDetails?.inboxes && Object.keys(selectedArchiveDetails.inboxes).length > 0 && (
                <ConversationHistory inboxes={selectedArchiveDetails.inboxes} />
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

ArchiveViewer.propTypes = {
  // No props needed - fetches its own data
};
