import React, { useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { Crosshair, Loader2, MapPin, X } from 'lucide-react';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';
import { PlaceEndpoint } from '../types/traffic';
import { isQuotaError } from '../utils/formatters';

interface PlaceSearchInputProps {
  id: string;
  label: string;
  placeholder: string;
  value: PlaceEndpoint;
  markerTag: string;
  markerTone: 'origin' | 'destination' | 'stop';
  isPickingOnMap?: boolean;
  onTogglePickOnMap?: () => void;
  onSelect: (endpoint: PlaceEndpoint) => void;
  onRemove?: () => void;
}

export const PlaceSearchInput: React.FC<PlaceSearchInputProps> = ({
  id,
  label,
  placeholder,
  value,
  markerTag,
  markerTone,
  isPickingOnMap = false,
  onTogglePickOnMap,
  onSelect,
  onRemove,
}) => {
  const placesLib = useMapsLibrary('places');
  const [inputText, setInputText] = useState(value.label || value.address);
  const [isFocused, setIsFocused] = useState(false);
  const [fetchingDetails, setFetchingDetails] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setInputText(value.label || value.address);
  }, [value.label, value.address]);

  const shouldFetch = isFocused && inputText.trim() !== (value.label || value.address).trim();
  const { suggestions, isLoading, resetSession } = useAutocompleteSuggestions(
    inputText,
    shouldFetch
  );

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsFocused(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSuggestionSelect = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    if (!placesLib || !suggestion.placePrediction) return;
    setFetchingDetails(true);
    try {
      const place = suggestion.placePrediction.toPlace();
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location', 'id'],
      });

      const loc = place.location
        ? { lat: place.location.lat(), lng: place.location.lng() }
        : undefined;
      const address =
        place.formattedAddress || suggestion.placePrediction.text.text || inputText;
      const displayLabel =
        place.displayName || suggestion.placePrediction.mainText?.text || address;

      setInputText(displayLabel);
      setIsFocused(false);
      resetSession();
      onSelect({
        label: displayLabel,
        address,
        location: loc,
        placeId: place.id,
      });
    } catch (err) {
      if (isQuotaError(err)) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
    } finally {
      setFetchingDetails(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (suggestions.length > 0) {
        void handleSuggestionSelect(suggestions[0]);
      } else if (inputText.trim().length > 2) {
        setIsFocused(false);
        onSelect({
          label: inputText.trim(),
          address: inputText.trim(),
        });
      }
    } else if (e.key === 'Escape') {
      setIsFocused(false);
    }
  };

  const badgeStyles =
    markerTone === 'origin'
      ? 'bg-slate-900 text-white'
      : markerTone === 'destination'
        ? 'bg-blue-600 text-white'
        : 'bg-slate-200 text-slate-800';

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center justify-between mb-1">
        <label htmlFor={id} className="text-xs font-medium text-slate-600">
          {label}
        </label>
        <div className="flex items-center gap-2">
          {onTogglePickOnMap && (
            <button
              type="button"
              onClick={onTogglePickOnMap}
              className={`inline-flex items-center gap-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isPickingOnMap
                  ? 'text-blue-600 underline'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
              title="Click on the map to set this location"
            >
              <Crosshair className="w-3.5 h-3.5" />
              {isPickingOnMap ? 'Click map...' : 'Pick on map'}
            </button>
          )}
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              className="text-xs text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
              aria-label={`Remove ${label}`}
            >
              Remove
            </button>
          )}
        </div>
      </div>

      <div className="relative flex items-center">
        <span
          className={`absolute left-2.5 w-5 h-5 rounded text-[11px] font-mono font-semibold flex items-center justify-center pointer-events-none ${badgeStyles}`}
        >
          {markerTag}
        </span>
        <input
          id={id}
          type="text"
          value={inputText}
          onFocus={() => setIsFocused(true)}
          onChange={(e) => setInputText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          autoComplete="off"
          className="w-full pl-9 pr-8 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors"
        />
        {(isLoading || fetchingDetails) ? (
          <Loader2 className="w-4 h-4 text-slate-400 animate-spin absolute right-2.5 pointer-events-none" />
        ) : inputText ? (
          <button
            type="button"
            onClick={() => {
              setInputText('');
              setIsFocused(true);
            }}
            className="absolute right-2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
            aria-label="Clear location"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      {isFocused && suggestions.length > 0 && (
        <ul
          role="listbox"
          className="absolute z-40 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-60 overflow-y-auto divide-y divide-slate-100"
        >
          {suggestions.map((suggestion, idx) => {
            const mainText = suggestion.placePrediction?.mainText?.text;
            const secondaryText = suggestion.placePrediction?.secondaryText?.text;
            const fullText = suggestion.placePrediction?.text.text ?? '';
            return (
              <li key={suggestion.placePrediction?.placeId || idx}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    void handleSuggestionSelect(suggestion);
                  }}
                  className="w-full text-left px-3 py-2.5 hover:bg-slate-50 transition-colors flex items-start gap-2.5 cursor-pointer"
                >
                  <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">
                      {mainText || fullText}
                    </div>
                    {secondaryText && (
                      <div className="text-xs text-slate-500 truncate">{secondaryText}</div>
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
